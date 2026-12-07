// Disqualification takes precedence even while lectures remain.
export function attendanceSubjectState({ eligibility, sessions = [], attended = 0, pending = 0, expectedLectures = 0, allSessionsEnded = false }) {
  if (eligibility?.isDisqualified) return 'lost';
  const complete = sessions.length > 0 && allSessionsEnded && pending === 0
    && sessions.length >= Math.max(0, Number(expectedLectures) || 0)
    && eligibility && attended >= eligibility.requiredAttendance;
  if (complete) return 'completed';
  return eligibility?.isAtRisk ? 'at-risk' : 'ongoing';
}
