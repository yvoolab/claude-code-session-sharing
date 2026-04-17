#!/bin/bash
# Claude Code SessionEnd hook — 会话正常结束时删除对应的未完成任务快照
# 只处理"用户主动结束"的情况；异常结束（断电/crash）不会触发此 hook，快照保留

set -uo pipefail

# ---- 读取 hook 输入 ----
HOOK_JSON="$(cat)"

# 调试：如果需要确认 hook 字段名，取消注释
# echo "$HOOK_JSON" > /tmp/claude-sessionend-$(date +%s).json

SESSION_ID="$(echo "$HOOK_JSON" | jq -r '.session_id // empty')"
# SessionEnd 的 matcher 字段名不确定，尝试几个可能的
REASON="$(echo "$HOOK_JSON" | jq -r '.reason // .matcher // .hook_event_name // empty')"

if [ -z "$SESSION_ID" ]; then
  exit 0
fi

HOSTNAME_SHORT="$(hostname -s)"
SNAPSHOT="${HOME}/claude-context/tasks/${HOSTNAME_SHORT}-${SESSION_ID}.md"

# 只有"用户主动结束"才删快照
case "$REASON" in
  prompt_input_exit|logout|clear)
    if [ -f "$SNAPSHOT" ]; then
      rm -f "$SNAPSHOT"
      (
        cd "${HOME}/claude-context" || exit 0
        git pull --rebase origin main -q 2>/dev/null || true
        git add tasks/ 2>/dev/null
        if git commit -m "auto-cleanup: ${HOSTNAME_SHORT} session done" -q 2>/dev/null; then
          git push -q 2>/dev/null || true
        fi
      ) &
    fi
    ;;
  # 其他情况（包括 resume 或未知）保留快照
esac

exit 0
