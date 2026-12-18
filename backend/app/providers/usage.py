from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    measured_calls: int = 0
    unmeasured_calls: int = 0

    def report(self):
        if self.measured_calls == 0 and self.unmeasured_calls:
            return None
        return {
            "input_tokens": self.input_tokens,
            "output_tokens": self.output_tokens,
            "total_tokens": self.input_tokens + self.output_tokens,
            "measured_calls": self.measured_calls,
            "unmeasured_calls": self.unmeasured_calls,
        }


_current: ContextVar[Usage | None] = ContextVar("inference_usage", default=None)


@contextmanager
def capture_usage():
    usage = Usage()
    token = _current.set(usage)
    try:
        yield usage
    finally:
        _current.reset(token)


def record_usage(input_tokens, output_tokens):
    usage = _current.get()
    if usage is None:
        return
    if type(input_tokens) is int and input_tokens >= 0 and type(output_tokens) is int and output_tokens >= 0:
        usage.input_tokens += input_tokens
        usage.output_tokens += output_tokens
        usage.measured_calls += 1
    else:
        usage.unmeasured_calls += 1
