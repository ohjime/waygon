package connectors

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/smtp"
	"net/textproto"
	"strings"
	"time"

	"github.com/ohjime/waygon/src/server/src/core"
)

// A vendor-neutral alternative, including SES SMTP endpoints. Never send
// credentials over unencrypted connections or accept a STARTTLS downgrade.
type smtpRelay struct {
	Host     string `json:"host"`
	Port     string `json:"port"`
	Username string `json:"username"`
	Password string `json:"password"`
	From     string `json:"from"`
}

func (s smtpRelay) ready() bool {
	return s.Host != "" && !strings.ContainsAny(s.Host, "/@: \t\r\n") && (s.Port == "465" || s.Port == "587") && s.Username != "" && s.Password != "" && mailbox(s.From)
}

// An explicit refusal means the relay did not accept the message. Lost
// connections are ambiguous only once the final DATA terminator was sent.
func smtpFailure(err error, handedOff bool) core.Acceptance {
	var response *textproto.Error
	if errors.As(err, &response) {
		if response.Code >= 400 && response.Code < 500 {
			return core.Acceptance{State: core.Busy}
		}
		return core.Acceptance{State: core.Rejected}
	}
	if handedOff {
		return core.Acceptance{State: core.Unknown}
	}
	var network net.Error
	if errors.As(err, &network) || errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, context.DeadlineExceeded) {
		return core.Acceptance{State: core.Busy}
	}
	return core.Acceptance{State: core.Rejected}
}
func (s smtpRelay) SendMail(ctx context.Context, m core.Letter) core.Acceptance {
	rejected := core.Acceptance{State: core.Rejected}
	if !valid(m) || !s.ready() {
		return rejected
	}
	addr := net.JoinHostPort(s.Host, s.Port)
	deadline, cancel := context.WithTimeout(ctx, 8*time.Second)
	defer cancel()
	conn, err := (&net.Dialer{}).DialContext(deadline, "tcp", addr)
	if err != nil {
		return smtpFailure(err, false)
	}
	defer conn.Close()
	end, _ := deadline.Deadline()
	if conn.SetDeadline(end) != nil {
		return rejected
	}
	secure := &tls.Config{ServerName: s.Host, MinVersion: tls.VersionTLS12}
	if s.Port == "465" {
		conn = tls.Client(conn, secure)
	}
	c, err := smtp.NewClient(conn, s.Host)
	if err != nil {
		return smtpFailure(err, false)
	}
	defer c.Close()
	if s.Port == "587" {
		if err = c.StartTLS(secure); err != nil {
			return smtpFailure(err, false)
		}
	}
	if err = c.Auth(smtp.PlainAuth("", s.Username, s.Password, s.Host)); err != nil {
		return smtpFailure(err, false)
	}
	if err = c.Mail(s.From); err != nil {
		return smtpFailure(err, false)
	}
	if err = c.Rcpt(m.To); err != nil {
		return smtpFailure(err, false)
	}
	w, err := c.Data()
	if err != nil {
		return smtpFailure(err, false)
	}
	if err = writeMail(w, s.From, m); err != nil {
		return smtpFailure(err, false)
	}
	if err = w.Close(); err != nil {
		return smtpFailure(err, true)
	}
	_ = c.Quit()
	return core.Acceptance{State: core.Accepted}
}
func writeMail(w io.Writer, from string, m core.Letter) error {
	_, err := fmt.Fprintf(w, "From: %s\r\nTo: %s\r\nDate: %s\r\nSubject: %s\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n",
		from, m.To, time.Now().UTC().Format(time.RFC1123Z), mime.QEncoding.Encode("utf-8", m.Subject))
	if err != nil {
		return err
	}
	q := quotedprintable.NewWriter(w)
	if _, err = io.WriteString(q, m.Text); err != nil {
		return err
	}
	return q.Close()
}
