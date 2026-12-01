"""Publish only allow-listed job status; raw academic and credential logs stay private."""
import json
import re
import sys
from pathlib import Path

PHASE = re.compile(r'^(Starting owner-only (?:manaba|schedule|assignments|news)|Finished (?:manaba|schedule|assignments|news): \d+(?:\.\d+)?s|Owner-only run completed: (?:success|attention))$')
MESSAGES = {
    'attention': '取得・出席・予定通知の処理は完了。Active!Mailは画像認証が必要なため、新着メール自動通知は未復旧です。',
    'success': '指定した処理が完了しました。',
    'blocked_quota': 'Firestoreの無料枠上限のため取得は未完了です。枠のリセット後に再実行してください。',
    'busy': '別の更新が実行中です。完了後に再実行してください。',
    'failed': '更新を完了できませんでした。保存済みデータは維持しています。',
}


def safe_job_lines(raw, exit_code):
    output = []
    status = 'failed'
    for line in raw.splitlines():
        if PHASE.fullmatch(line):
            output.append(line)
            if line == 'Owner-only run completed: success' and exit_code == 0:
                status = 'success'
        if line.startswith('{'):
            try:
                data = json.loads(line)
                if data.get('status') in MESSAGES:
                    candidate = data['status']
                    if candidate != 'success' or exit_code == 0:
                        status = candidate
            except (ValueError, AttributeError):
                pass
    if exit_code != 0 and status in {'success', 'attention'}:
        status = 'failed'
    output.append(f'結果：{status} / {MESSAGES[status]}')
    return output


if __name__ == '__main__':
    path, code = sys.argv[1:3]
    for line in safe_job_lines(Path(path).read_text(encoding='utf-8', errors='replace'), int(code)):
        print(line)
