package core

import (
	"slices"
	"strconv"
	"strings"
)

var VehicleTypes = []string{"Sedan", "SUV", "Stretch Limo", "Stretch SUV", "Minivan", "Van", "Sprinter", "Mini Bus", "Bus"}
var Equipment = []string{"Luxury", "WAV", "Taxi"}

func AllowedOptions(values, allowed []string) bool {
	for i, v := range values {
		if !slices.Contains(allowed, v) || slices.Contains(values[:i], v) {
			return false
		}
	}
	return true
}

// Ride inputs are instructions supplied by the fleet and answers supplied by
// the booker. Only the published subset is included on a public request form.
type RideInput struct {
	Name     string   `json:"name" minLength:"1" maxLength:"80"`
	Kind     string   `json:"kind" enum:"Text,Number,Dropdown,Airport,Passengers"`
	Required bool     `json:"required"`
	Options  []string `json:"options,omitempty" nullable:"false" maxItems:"30"`
	Min      *int     `json:"min,omitempty" minimum:"0" maximum:"999999"`
	Max      *int     `json:"max,omitempty" minimum:"0" maximum:"999999"`
}
type Answer struct {
	Name  string `json:"name" minLength:"1" maxLength:"80"`
	Value string `json:"value" maxLength:"250"`
}

func CheckInputs(fields []RideInput, capacity int) error {
	seen := map[string]bool{}
	people := false
	for i, f := range fields {
		name := strings.TrimSpace(f.Name)
		fields[i].Name = name
		if name == "" || seen[strings.ToLower(name)] {
			return Invalid("Give each ride field a different name.")
		}
		seen[strings.ToLower(name)] = true
		if f.Kind == "Passengers" {
			if people || f.Min != nil && (*f.Min > capacity || *f.Min < 1) || f.Max != nil && (*f.Max > capacity || *f.Max < 1) {
				return Invalid("Use one passenger range within the vehicle capacity.")
			}
			people = true
		}
		if f.Min != nil && f.Max != nil && *f.Min > *f.Max || (f.Min != nil || f.Max != nil) && f.Kind != "Passengers" && f.Kind != "Number" {
			return Invalid("Check the minimum and maximum for this number field.")
		}
		if (f.Kind == "Dropdown") != (len(f.Options) > 0) {
			return Invalid("Add choices to each dropdown field.")
		}
		unique := map[string]bool{}
		for j, v := range f.Options {
			v = strings.TrimSpace(v)
			if v == "" || len([]rune(v)) > 100 || unique[strings.ToLower(v)] {
				return Invalid("Use distinct choices up to 100 characters.")
			}
			unique[strings.ToLower(v)] = true
			fields[i].Options[j] = v
		}
	}
	return nil
}

func CheckAnswers(fields []RideInput, answers []Answer, passengers int) error {
	values := map[string]string{}
	for _, a := range answers {
		if _, found := values[a.Name]; found {
			return Invalid("Each ride field takes one response.")
		}
		values[a.Name] = strings.TrimSpace(a.Value)
	}
	for _, f := range fields {
		v := values[f.Name]
		if f.Kind == "Passengers" {
			v = strconv.Itoa(passengers)
		} else {
			delete(values, f.Name)
		}
		if v == "" {
			if f.Required {
				return Invalid("Complete the required ride field “" + f.Name + "”.")
			}
			continue
		}
		switch f.Kind {
		case "Number", "Passengers":
			n, err := strconv.Atoi(v)
			if err != nil || n < 0 || n > 999999 || f.Min != nil && n < *f.Min || f.Max != nil && n > *f.Max {
				return Invalid("Check the number for “" + f.Name + "”.")
			}
		case "Dropdown":
			if !slices.Contains(f.Options, v) {
				return Invalid("Choose an available option for “" + f.Name + "”.")
			}
		}
	}
	if len(values) > 0 {
		return Invalid("Ride fields changed. Review the service and enter the current details.")
	}
	return nil
}
