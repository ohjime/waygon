package main

import (
	"log"

	"evertransit.local/server/src/app"
)

func main() {
	if err := app.Run(); err != nil {
		log.Fatal(err)
	}
}
