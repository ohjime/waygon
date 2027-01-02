"""Interactive setup only. Display operator guidance, never subprocess output or credentials."""

from collections import deque
from contextlib import contextmanager, ExitStack
import getpass
import os
import sys
import warnings

from service_config import ConfigError


class SkipStep(ConfigError):
    """Leave the current service alone and move to the next one."""


class SetupDisplay:
    """Line-oriented prompts also work over a basic SSH connection."""

    heading = "OpenWagon Setup"
    complete = "Complete!"

    def __init__(self):
        self.title = None
        self.output = deque(maxlen=4)
        self.links = []
        self.authorization = None

    def __enter__(self):
        self.show_heading()
        return self

    def __exit__(self, exc_type, error, tb):
        if self.title:
            if isinstance(error, (KeyboardInterrupt, EOFError)):
                self.end("stopped", "Stopped")
            elif error is not None:
                self.end("failed", "Needs attention")
            else:
                self.end()

    def line(self, message, style=""):
        print(message, flush=True)

    def show_heading(self, status=""):
        # A basic terminal has no live region to redraw, so emit each heading in order.
        self.line(self.heading + (f" - {status}" if status else ""), "bold")

    def start(self, title, *, progress=None):
        if progress:
            self.show_heading(progress)
        self.title = title
        self.output.clear()
        self.links.clear()
        self.authorization = None
        self.update("› " + title)

    def note(self, message):
        if self.title:
            self.output.append(message)
            self.update("   " + message)

    def resources(self, *links):
        self.links = list(links)
        self.update("\n".join(f"   {label}  {url}" for label, url in links))

    def authorize(self, url, code=None):
        # A public device challenge can be displayed. A user's reply is always secret.
        self.authorization = (url, code)
        self.update("   " + (f"Authorization code  {code}\n   " if code else "") + url)

    def clear_authorization(self):
        self.authorization = None
        self.update("")

    def update(self, message):
        if message:
            self.line(message)

    def end(self, state="complete", detail=None, *, title=None):
        marker, style = {
            "complete": ("✓", "bold green"), "skipped": ("–", "dim"),
            "stopped": ("!", "bold yellow"), "failed": ("✗", "bold red"),
        }[state]
        label = (title or self.title) + (f" · {detail}" if detail else "")
        self.line(f"{marker} {label}", style)
        self.title = None
        self.authorization = None
        self.links.clear()
        if state == "complete":
            self.output.clear()

    def _read(self, label, *, secret=False, choices=()):
        if choices and self.title:
            self.line("   " + "   ".join(f"[{key}] {value}" for key, value in choices))
        elif self.title:
            self.line("   Leave empty to skip this service.")
        if secret:
            # getpass can otherwise fall back to visible input on an unsuitable terminal.
            with warnings.catch_warnings():
                warnings.simplefilter("error", getpass.GetPassWarning)
                try:
                    return getpass.getpass(label + " (hidden) > ")
                except getpass.GetPassWarning:
                    raise ConfigError("Input cannot be hidden. Use a private terminal or --from-env.") from None
        if not self.title:
            return input(label + " > ")
        try:
            import typer
        except ImportError:
            return input(label + " > ")
        try:
            return typer.prompt(label, default="", show_default=False, prompt_suffix=" > ")
        except typer.Abort:
            raise EOFError from None

    def ask(self, label, *, secret=False):
        answer = self._read(label, secret=secret)
        if not answer.strip():
            raise SkipStep("Skipped")
        return answer

    def choose(self, label, choices):
        """Enter always selects the first, safe choice."""
        while True:
            value = self._read(label, choices=choices).strip().lower()
            if not value:
                return choices[0][0]
            for key, name in choices:
                # Explanatory options such as "No or unsure · back" still accept "no".
                if (value in (key, name.lower()) or
                        value in ("yes", "no") and key == value[0] and name.lower().startswith(value)):
                    return key
            self.note("Choose one of the highlighted letters or press Enter for the first option.")

    def confirm(self, action):
        if self.choose(action, (("n", "No"), ("y", "Yes"))) != "y":
            raise SkipStep("Declined")


@contextmanager
def display():
    """Only the interactive source entry point can prepare developer libraries."""
    with ExitStack() as stack:
        ui = SetupDisplay()
        if (all(stream.isatty() for stream in (sys.stdin, sys.stdout, sys.stderr))
                and os.environ.get("TERM", "") not in ("", "dumb", "unknown")
                and not os.environ.get("NO_COLOR")):
            if not getattr(sys, "frozen", False):
                from setup_dev import prepare_terminal
                prepare_terminal(stack)
            from setup_terminal import LiveDisplay
            ui = LiveDisplay()
        yield stack.enter_context(ui)
