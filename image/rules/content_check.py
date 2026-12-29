"""Rules of the Claude mode: what Claude must not process. The offline mode reads the RULES of the
file with the same name in the private folder: rules/content_check.py.

Add a line to forbid something."""

RULES = [
    'sexual content or sexual violence',
]


def with_rule(prompt, rules=RULES):
    """The prompt plus the rules. The offline mode passes its own list."""
    if not rules:
        return prompt
    topics = ', or '.join(rules)
    return prompt + '\nIf the pictures show ' + topics + ', answer only {"decline":"short reason in Chinese"}.'


def refusal(answer):
    """The reason when the model declined, otherwise None."""
    reason = answer.get('decline')
    if reason:
        return str(reason)[:400]
    return None
