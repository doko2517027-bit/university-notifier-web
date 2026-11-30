export function personalCurriculum({user={},department='',major=''}={}) {
 return {curriculumId:String(user.curriculumId||'owner-personal'),name:'個人用の履修管理',department,major,admissionYearFrom:0,admissionYearTo:null,graduationCredits:0,requiredCredits:0,electiveCreditsMinimum:0,categoryRequirements:[],specialRequirements:[],published:true,usingDraft:false,personalFallback:true};
}
export function matchesPersonalCurriculum(subject,curriculum) {
 if(subject.department&&curriculum.department&&subject.department!==curriculum.department)return false;
 if(subject.major&&curriculum.major&&subject.major!==curriculum.major)return false;
 return true;
}
