// Failed writes are never reported as successful stamps.
export function attendanceSaveErrorMessage(error) {
  const code = String(error?.code || '').replace(/^firestore\//, '');
  if (code === '8' || code === 'resource-exhausted') {
    return 'Firebaseの利用上限に達しているため、打刻を保存できません。画面が表示されていても保存先は回復していない場合があります。この打刻は保存されていません。上限の回復後に再試行するか、科目別の編集から記録してください。';
  }
  if (['permission-denied', 'unauthenticated'].includes(code)) {
    return '保存に必要なログイン権限を確認できませんでした。この打刻は保存されていません。再ログインしてからお試しください。';
  }
  if (['unavailable', 'deadline-exceeded', 'aborted', 'failed-precondition'].includes(code)) {
    return '通信または保存処理を完了できませんでした。再読み込みして記録を確認し、未記録の場合はもう一度お試しください。';
  }
  return '出席記録を保存できませんでした。記録を確認してから、もう一度お試しください。';
}
