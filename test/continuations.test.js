const test=require('node:test');
const assert=require('node:assert/strict');
const {parseDirectory}=require('../server/excel');
test('La Vega continuation sections form two groups with four and two teams',()=>{
 const cells={};
 const block=(r,title,teams)=>{
  cells[`${r},1`]=title;
  teams.forEach((members,i)=>{cells[`${r+1},${i+1}`]=`EQUIPO ${i+1}`;members.forEach((m,j)=>cells[`${r+2+j},${i+1}`]=m);cells[`${r+2+members.length},${i+1}`]='6 integrantes';});
 };
 block(1,'MUJERES · STEPHANIE GARCÍA · 1',[['Carmen'],['Alaisha'],['Yoldania']]);
 cells['10,1']='MUJERES · STEPHANIE GARCÍA · 2';cells['11,1']='EQUIPO 4';cells['12,1']='Fidelina';cells['13,1']='6 integrantes';
 block(20,'HOMBRES · JOSHUA CASTILLO · 1',[['Carlos (Tl-Hombres)','Carlos','Persona A'],['Agustín','Persona B'],[]]);
 block(30,'HOMBRES · JOSHUA CASTILLO · 2',[['Anderson','Persona A'],['Emmanuel']]);
 const result=parseDirectory([{name:'La Vega',cells,maxRow:36}]);
 const groups=result.branches[0].groups;
 assert.equal(groups.length,2);
 assert.deepEqual(groups.map(g=>g.name),['Mujeres · Stephanie García','Hombres · Joshua Castillo']);
 assert.deepEqual(groups.map(g=>g.teams.map(t=>t.num)),[[1,2,3,4],[1,2]]);
 assert.deepEqual(groups[1].teams[0].members.map(m=>m.name),['Carlos','Persona A','Anderson']);
 assert.equal(groups[1].teams[0].members[0].leader,true);
 assert.deepEqual(groups[1].teams[1].members.map(m=>m.name),['Agustín','Persona B','Emmanuel']);
});
