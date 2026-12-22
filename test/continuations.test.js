const test=require('node:test');
const assert=require('node:assert/strict');
const {parseDirectory}=require('../server/excel');
test('La Vega continuation sections form two groups with four and two teams',()=>{
 const cells={};
 const block=(r,title,teams)=>{
  cells[`${r},1`]=title;
  teams.forEach((members,i)=>{cells[`${r+1},${i+1}`]=`EQUIPO ${i+1}`;members.forEach((m,j)=>cells[`${r+2+j},${i+1}`]=m);cells[`${r+2+members.length},${i+1}`]='6 integrantes';});
 };
 block(1,'MUJERES · ANA PRUEBA · 1',[['Uno'],['Dos'],['Tres']]);
 cells['10,1']='MUJERES · ANA PRUEBA · 2';cells['11,1']='EQUIPO 4';cells['12,1']='Cuatro';cells['13,1']='6 integrantes';
 block(20,'HOMBRES · JUAN PRUEBA · 1',[['Pedro (Tl-Hombres)','Pedro','Persona A'],['Luis','Persona B'],[]]);
 block(30,'HOMBRES · JUAN PRUEBA · 2',[['Mateo','Persona A'],['Tomás']]);
 const result=parseDirectory([{name:'La Vega',cells,maxRow:36}]);
 const groups=result.branches[0].groups;
 assert.equal(groups.length,2);
 assert.deepEqual(groups.map(g=>g.name),['Mujeres · Ana Prueba','Hombres · Juan Prueba']);
 assert.deepEqual(groups.map(g=>g.teams.map(t=>t.num)),[[1,2,3,4],[1,2]]);
 assert.deepEqual(groups[1].teams[0].members.map(m=>m.name),['Pedro','Persona A','Mateo']);
 assert.equal(groups[1].teams[0].members[0].leader,true);
 assert.deepEqual(groups[1].teams[1].members.map(m=>m.name),['Luis','Persona B','Tomás']);
});
