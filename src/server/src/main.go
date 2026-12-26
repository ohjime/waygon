package main

import (
	"log"

	"github.com/ohjime/waygon/src/server/src/app"
)

func main() {
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
