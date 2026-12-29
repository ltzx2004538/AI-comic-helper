"""Claude as the one who looks at pictures, in place of the local model. It gets no tools and only answers with text."""
import base64
import io
import json
import os
import shutil
import subprocess

TIMEOUT = 300
running = None


class ClaudeError(Exception):
    pass


def stop():
    if running:
        running.kill()


def ask(pictures, prompt, folder):
    global running
    program = os.environ.get('AI_IMAGE_CLAUDE_BIN') or shutil.which('claude')
    if not program:
        raise ClaudeError('claude command not found')
    content = []
    for picture in pictures:
        data = io.BytesIO()
        picture.convert('RGB').save(data, 'JPEG', quality=90)
        content.append({'type': 'image', 'source': {'type': 'base64', 'media_type': 'image/jpeg', 'data': base64.b64encode(data.getvalue()).decode()}})
    content.append({'type': 'text', 'text': prompt})
    command = [program, '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--model', os.environ.get('AI_IMAGE_CLAUDE_MODEL') or 'opus']
    # Started from inside Claude Code, these would make it join that session instead of using the saved login.
    env = {name: value for name, value in os.environ.items() if not name.startswith('CLAUDE')}
    running = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8', env=env, cwd=folder)
    try:
        out, errors = running.communicate(json.dumps({'type': 'user', 'message': {'role': 'user', 'content': content}}) + '\n', timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        running.kill()
        raise ClaudeError('no answer within 5 minutes') from None
    finally:
        running = None
    result = None
    for line in out.splitlines():
        try:
            message = json.loads(line)
        except ValueError:
            continue
        if message.get('type') == 'result':
            result = message
    if not result or result.get('is_error'):
        raise ClaudeError(str((result or {}).get('result') or errors or 'no answer')[:400])
    return result.get('result') or ''
