export function isPrimaryDeviceAuditViewer(currentUser, claims) {
  return (
    ["2510044","2510058"].includes(claims?.studentNumber) && currentUser?.uid === `caremate-${claims.studentNumber}` &&
    claims?.admin === true
  );
}
