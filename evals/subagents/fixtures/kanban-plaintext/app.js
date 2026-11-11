const COLS=['To do','Doing','Done'];
let cards=JSON.parse(localStorage.getItem('kanban.cards')||'[]');
let ui=JSON.parse(localStorage.getItem('kanban.ui')||'{"q":"","sort":false}');
const $=id=>document.getElementById(id);
const save=()=>{localStorage.setItem('kanban.cards',JSON.stringify(cards));
  localStorage.setItem('kanban.ui',JSON.stringify(ui));};
$('search').value=ui.q;$('sort').checked=ui.sort;
$('add').onsubmit=e=>{e.preventDefault();
  const t=$('title').value.trim();if(!t)return;
  cards.push({id:Date.now()+Math.random(),title:t,due:$('due').value,col:0});
  $('title').value='';$('due').value='';save();render();};
$('search').oninput=e=>{ui.q=e.target.value;save();render();};
$('sort').onchange=e=>{ui.sort=e.target.checked;save();render();};
function move(c,d){const n=c.col+d;if(n<0||n>2)return;c.col=n;save();render();}
function render(){
  const b=$('board');b.innerHTML='';
  const q=ui.q.toLowerCase();
  COLS.forEach((name,i)=>{
    const col=document.createElement('div');col.className='col';
    col.innerHTML='<h2></h2>';col.firstChild.textContent=name;
    col.ondragover=e=>{e.preventDefault();col.classList.add('over');};
    col.ondragleave=()=>col.classList.remove('over');
    col.ondrop=e=>{e.preventDefault();const c=cards.find(x=>String(x.id)===e.dataTransfer.getData('text'));
      if(c){c.col=i;save();}render();};
    let list=cards.filter(c=>c.col===i&&c.title.toLowerCase().includes(q));
    if(ui.sort)list.sort((a,b)=>!a.due?(!b.due?0:1):!b.due?-1:a.due.localeCompare(b.due));
    if(!list.length){const p=document.createElement('p');p.className='empty';p.textContent='No cards';col.append(p);}
    list.forEach(c=>{
      const d=document.createElement('div');d.className='card';d.draggable=true;
      d.ondragstart=e=>e.dataTransfer.setData('text',String(c.id));
      const t=document.createElement('span');t.className='t';t.textContent=c.title;
      t.contentEditable='plaintext-only';
      t.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();t.blur();}};
      t.onblur=()=>{const v=t.textContent.trim();if(v&&v!==c.title){c.title=v;save();}render();};
      d.append(t);
      if(c.due){const s=document.createElement('small');s.textContent='Due '+c.due;d.append(s);d.append(document.createElement('br'));}
      const mk=(txt,fn)=>{const x=document.createElement('button');x.textContent=txt;x.onclick=fn;d.append(x);};
      if(i>0)mk('←',()=>move(c,-1));
      if(i<2)mk('→',()=>move(c,1));
      mk('Delete',()=>{cards=cards.filter(x=>x!==c);save();render();});
      col.append(d);});
    b.append(col);});
}
render();
