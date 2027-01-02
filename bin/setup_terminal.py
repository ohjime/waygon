"""Rich progress and inline Textual questions for OpenWagon Setup."""

from rich.align import Align
from rich.console import Console, Group
from rich.live import Live
from rich.padding import Padding
from rich.panel import Panel
from rich.spinner import Spinner
from rich.style import Style
from rich.text import Text
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.widgets import Input, OptionList, Static

from setup_display import SetupDisplay, SkipStep


class Question(App):
    """Keep the current heading visible above the steps and inline prompt."""

    ENABLE_COMMAND_PALETTE = False
    BINDINGS = [
        Binding("escape", "skip", show=False, priority=True),
        Binding("ctrl+c,ctrl+d", "stop", show=False, priority=True),
    ]
    CSS = """
    Screen { height: auto; background: ansi_default; color: ansi_default; }
    Static { height: auto; }
    #heading { dock: top; height: 1; }
    #question { margin: 1 0 0 3; text-style: bold; }
    Input, OptionList { margin: 0 1 0 3; height: auto; max-width: 84; background: ansi_default; }
    Input { border: tall ansi_cyan; padding: 0 1; }
    OptionList { border: round ansi_cyan; max-height: 8; }
    OptionList > .option-list--option-highlighted { background: ansi_cyan; color: ansi_black; text-style: bold; }
    #hint { margin-left: 3; color: $text-muted; }
    Screen.compact #question { margin: 0 0 0 3; }
    """

    def __init__(self, phase, label, *, secret=False, choices=()):
        super().__init__(ansi_color=True)
        self.theme = "ansi-dark"
        self.phase = phase
        self.label = label
        self.secret = secret
        self.choices = choices

    def compose(self) -> ComposeResult:
        heading, *steps = self.phase.renderables
        yield Static(heading, id="heading")
        yield Static(Group(*steps))
        yield Static(Text(self.label), id="question")
        if self.choices:
            yield OptionList(*(Text(f" {key}   {name}") for key, name in self.choices), compact=True)
            hint = "↑ ↓  Select   Enter  Confirm   Esc  Skip   Ctrl+C  Stop"
        else:
            yield Input(placeholder="Hidden input" if self.secret else "Type or paste a value",
                        password=self.secret, select_on_focus=False)
            hint = "Enter  Continue   Esc  Skip   Ctrl+C  Stop"
        yield Static(hint, id="hint")

    def on_mount(self):
        self.query_one(OptionList if self.choices else Input).focus()
        self.call_after_refresh(self.screen.scroll_end, animate=False)

    def on_resize(self, event):
        self.screen.set_class(event.size.height < 18, "compact")
        self.call_after_refresh(self.screen.scroll_end, animate=False)

    def copy_to_clipboard(self, text):
        if not self.secret:
            super().copy_to_clipboard(text)

    def on_key(self, event):
        if self.choices and event.key.lower() in dict(self.choices):
            self.exit(event.key.lower())

    def on_option_list_option_selected(self, event):
        self.exit(self.choices[event.option_index][0])

    def on_input_submitted(self, event):
        self.exit(event.value)

    def action_skip(self):
        self.exit(None)

    def action_stop(self):
        self.exit(None, return_code=1)


def link(label, url):
    return Text(label, style=Style(color="bright_cyan", link=url, underline=True))


class LiveDisplay(SetupDisplay):
    def __init__(self, console=None):
        super().__init__()
        self.console = console or Console(highlight=False)
        self.live = None
        self.history = []
        self.show_heading()

    def show_heading(self, status=""):
        self.header = Text(self.heading, style="bold")
        if status:
            self.header.append(" - ")
            self.header.append(status, style="green" if status == self.complete else "cyan")

    def __exit__(self, exc_type, error, tb):
        super().__exit__(exc_type, error, tb)
        self.pause()
        self.console.print(Group(self.header, *self.history))

    def line(self, message, style=""):
        # Redraw collapsed steps with the heading, then commit the whole frame once on exit.
        self.history.append(Text(message, style=style))

    def render(self, *, waiting=False):
        title = Text(self.title, style="bold cyan")
        rows = [self.header, *self.history]
        rows.append(Text.assemble(("› ", "cyan"), title) if waiting else Spinner("dots", title, style="cyan"))
        for message in self.output:
            rows.append(Text("   " + message, style="dim", overflow="ellipsis", no_wrap=True))
        if self.links:
            links = Text("   ")
            links.append_text(Text("   ").join(link(label + " ↗", url) for label, url in self.links))
            rows.append(links)
        if self.authorization:
            url, code = self.authorization
            content = Align.center(Text(code or "Enter the code from Google below", style="bold bright_magenta"))
            caption = url if code else "Sign in at accounts.google.com ↗"
            rows.append(Padding(Panel(content, title=Text("AUTHORIZATION CODE", style="bold magenta"),
                                      subtitle=link(caption, url), border_style="magenta",
                                      width=52, padding=(1, 2)), (1, 0, 0, 3)))
        return Group(*rows)

    def update(self, message):
        if self.live is None:
            self.live = Live(self.render(), console=self.console, refresh_per_second=10, transient=True,
                             redirect_stdout=False, redirect_stderr=False)
            self.live.start(refresh=True)
        else:
            self.live.update(self.render(), refresh=True)

    def pause(self):
        if self.live is not None:
            self.live.stop()
            self.live = None

    def _read(self, label, *, secret=False, choices=()):
        # Never let Live redraw on top of a password or move the cursor during entry.
        self.pause()
        question = Question(self.render(waiting=True), label, secret=secret, choices=choices)
        answer = question.run(inline=True, mouse=False)
        if question.return_code:
            raise KeyboardInterrupt
        if answer is None:
            raise SkipStep("Skipped")
        return answer

    def end(self, state="complete", detail=None):
        self.pause()
        super().end(state, detail)
        if state in ("stopped", "failed"):
            for message in self.output:
                self.line("   " + message, "dim")


if __name__ == "__main__":
    # The launcher probes the installed UI before offering a temporary environment.
    from importlib.metadata import version

    def release(name):
        return tuple(int(part) for part in version(name).split(".")[:3])

    if not (release("rich") >= (13, 7, 0) and (8, 2, 8) <= release("textual") < (9,)
            and release("typer") >= (0, 16, 0)):
        raise SystemExit(1)
