'use strict';

// 全部為虛構資料。固定年月，測試時以台灣時間 2026/12/16 開始。
const sequence = length => Array.from({length}, (_,i) => i+1);
function schedule(rows, coveredDays = [16,17]) {
  return {schemaVersion:2, year:2026, month:12, coveredDays,
    employees:rows.map(([group,name,...values]) => ({
      group, name, shifts:Object.fromEntries(coveredDays.map((d,i)=>[d,values[i%values.length]]))
    }))};
}
const demo = ['餐飲','商售','展覽','機動','管理職','測試組甲','測試組乙','長組別名稱'.repeat(8)];
const half = [['展覽','範例展甲','O','B'],['展覽','範例展乙','B','休']];
module.exports = {
  exhibition:schedule(half),
  mobile:schedule([['機動','範例機甲','B','O']]),
  store:schedule([['商售','範例商甲','O','B'],['管理職','範例管甲','A','休']]),
  food:schedule([['餐飲','範例餐甲','A',null],['管理職','範例管乙','休','B']]),
  half:schedule(half,sequence(15)),
  full:schedule([['展覽','範例展甲',null,'A'],half[1]],sequence(31)),
  names:schedule([['甲組','同名範例','A','B'],['乙組','同名範例','O','休']]),
  large:schedule(demo.flatMap((group,i)=>sequence(40).map(j=>[group,'模擬'+(i+1)+'組'+String(j).padStart(2,'0')+'號',j%2?'A':'B','休']))),
  legacy:{schemaVersion:1,year:2026,month:12,coveredDays:[16,17],employees:[{name:'範例舊甲',shifts:{16:'O',17:'休'}}]}
};
