export function mergeApprovedUsers(accounts, localRows = []) {
 const local=new Map(localRows.map(row=>[row.id,row]));
 return accounts.filter(row=>row.active===true && /^\d{7}$/.test(row.studentNumber)).map(row=>({
  ...(local.get(row.studentNumber)||{}),id:row.studentNumber,name:String(row.name||'氏名未登録'),
  role:row.role==='admin'?'admin':'member',department:String(row.department||''),major:String(row.major||''),grade:String(row.grade||''),
  experienceMode:row.experienceMode,hasManabaPassword:row.hasManabaPassword===true,manabaVerified:row.manabaVerified===true,
  assignmentNotifications:row.assignmentNotifications===true,lastLoginAt:row.lastLoginAt||null,
  _directoryOnly:!local.has(row.studentNumber),
 })).sort((a,b)=>a.id.localeCompare(b.id));
}
