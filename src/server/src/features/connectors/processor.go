package connectors

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
	stripeapi "github.com/stripe/stripe-go/v87"
)

var customerPattern = regexp.MustCompile(`^cus_[A-Za-z0-9]{3,128}$`)
var methodPattern = regexp.MustCompile(`^pm_[A-Za-z0-9]{3,128}$`)
var lastFour = regexp.MustCompile(`^[0-9]{4}$`)

func (s stripe) read(ctx context.Context, path string, v any) error {
	if !s.ready() {
		return invalidCheckout
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://api.stripe.com/v1/"+path, nil)
	if err != nil {
		return invalidCheckout
	}
	req.Header.Set("Authorization", "Bearer "+s.Key)
	req.Header.Set("Stripe-Version", stripeapi.APIVersion)
	res, err := httpClient.Do(req)
	if err != nil {
		return invalidCheckout
	}
	defer res.Body.Close()
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 3<<20)).Decode(v) != nil {
		return invalidCheckout
	}
	return nil
}
func (s stripe) Inspect(ctx context.Context, view, customer, cursor string) (core.ProcessorPage, error) {
	out := core.ProcessorPage{Enabled: true, Live: s.Live()}
	var endpoint string
	params := url.Values{"limit": {"25"}}
	if cursor != "" {
		params.Set("starting_after", cursor)
	}
	switch view {
	case "banking":
		var account struct {
			Object       string
			Submitted    bool `json:"details_submitted"`
			Charges      bool `json:"charges_enabled"`
			Payouts      bool `json:"payouts_enabled"`
			Requirements struct {
				Due     []string `json:"currently_due"`
				Pending []string `json:"pending_verification"`
				Reason  string   `json:"disabled_reason"`
			}
		}
		if s.read(ctx, "account", &account) != nil || account.Object != "account" {
			return out, invalidCheckout
		}
		out.Bank = &core.BankStatus{Submitted: account.Submitted, Charges: account.Charges, Payouts: account.Payouts, Pending: len(account.Requirements.Pending), Due: len(account.Requirements.Due), DisabledReason: account.Requirements.Reason}
		endpoint = "payouts"
	case "disputes":
		endpoint = "disputes"
	case "cards":
		if !customerPattern.MatchString(customer) {
			return out, invalidCheckout
		}
		out.Linked = true
		endpoint = "customers/" + customer + "/payment_methods"
		params.Set("type", "card")
		params.Set("limit", "100")
	default:
		return out, invalidCheckout
	}
	var reply struct {
		Object string
		More   bool `json:"has_more"`
		Data   []struct {
			ID, Object, Currency, Status, Reason, Customer string
			Payment                                        string `json:"payment_intent"`
			Evidence                                       struct {
				Due int64 `json:"due_by"`
			} `json:"evidence_details"`
			Live    *bool `json:"livemode"`
			Amount  int
			Created int64
			Arrival int64 `json:"arrival_date"`
			Card    struct {
				Brand, Last4 string
				Month        int `json:"exp_month"`
				Year         int `json:"exp_year"`
			}
		}
	}
	if s.read(ctx, endpoint+"?"+params.Encode(), &reply) != nil || reply.Object != "list" || reply.Data == nil {
		return out, invalidCheckout
	}
	for _, v := range reply.Data {
		if v.ID == "" || v.Live == nil || *v.Live != s.Live() {
			return out, invalidCheckout
		}
		if reply.More {
			out.Next = v.ID
		}
		if view == "cards" {
			c := v.Card
			if v.Object != "payment_method" || !methodPattern.MatchString(v.ID) || v.Customer != customer || c.Brand == "" || !lastFour.MatchString(c.Last4) || c.Month < 1 || c.Month > 12 || c.Year < 2000 {
				return out, invalidCheckout
			}
			now := time.Now().UTC()
			expired := c.Year < now.Year() || c.Year == now.Year() && c.Month < int(now.Month())
			out.Cards = append(out.Cards, core.CardSummary{Method: v.ID, Choice: core.CardChoice(customer, v.ID), Expired: expired, Brand: c.Brand, Last4: c.Last4})
			continue
		}
		if (view == "disputes" && v.Object != "dispute") || (view == "banking" && v.Object != "payout") || v.Created <= 0 || v.Status == "" || len(v.Currency) != 3 {
			return out, invalidCheckout
		}
		item := core.ProcessorItem{ID: v.ID, Date: time.Unix(v.Created, 0).UTC(), Status: v.Status, Amount: v.Amount, Currency: strings.ToUpper(v.Currency), Payment: v.Payment, Reason: v.Reason}
		date := v.Evidence.Due
		if view == "banking" {
			date = v.Arrival
		}
		if date > 0 {
			at := time.Unix(date, 0).UTC()
			item.Due = &at
		}
		out.Items = append(out.Items, item)
	}
	return out, nil
}

func (s stripe) create(ctx context.Context, endpoint, key string, params url.Values, reply any) error {
	if !s.ready() {
		return invalidCheckout
	}
	status, _, body := post(ctx, "https://api.stripe.com/v1/"+endpoint, "application/x-www-form-urlencoded", strings.NewReader(params.Encode()),
		s.postHeaders(key))
	if status == 400 || status == 401 || status == 403 || status == 404 || status == 422 {
		return core.ErrCheckoutRefused
	}
	if status != 200 || json.Unmarshal(body, reply) != nil {
		return invalidCheckout
	}
	return nil
}
func (s stripe) NewCustomer(ctx context.Context, id string) (string, error) {
	var customer struct {
		ID, Object string
		Live       bool `json:"livemode"`
	}
	if err := s.create(ctx, "customers", "waygon-profile-"+id, url.Values{"metadata[waygon_profile]": {id}}, &customer); err != nil {
		return "", err
	}
	if customer.Object != "customer" || !customerPattern.MatchString(customer.ID) || customer.Live != s.Live() {
		return "", invalidCheckout
	}
	return customer.ID, nil
}
func (s stripe) CardSession(ctx context.Context, customer, operation, action, returnURL string) (string, error) {
	if !customerPattern.MatchString(customer) {
		return "", invalidCheckout
	}
	var page struct {
		URL, Customer, Object, Mode string
		Live                        bool `json:"livemode"`
	}
	form := url.Values{"customer": {customer}}
	var endpoint, object, host string
	switch action {
	case "add":
		endpoint, object, host = "checkout/sessions", "checkout.session", "checkout.stripe.com"
		form.Set("mode", "setup")
		form.Set("allowed_payment_method_types[0]", "card")
		form.Set("success_url", returnURL)
		form.Set("cancel_url", returnURL)
		form.Set("currency", "cad")
	case "manage":
		endpoint, object, host = "billing_portal/sessions", "billing_portal.session", "billing.stripe.com"
		form.Set("return_url", returnURL)
		form.Set("flow_data[type]", "payment_method_update")
	default:
		return "", invalidCheckout
	}
	if err := s.create(ctx, endpoint, "waygon-card-"+operation, form, &page); err != nil {
		return "", err
	}
	u, err := url.Parse(page.URL)
	if err != nil || u.Scheme != "https" || u.Host != host || u.User != nil || page.Customer != customer || page.Object != object || page.Live != s.Live() || action == "add" && page.Mode != "setup" {
		return "", invalidCheckout
	}
	return page.URL, nil
}
