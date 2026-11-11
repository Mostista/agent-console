const $=id=>document.getElementById(id);
let st=JSON.parse(localStorage.getItem('list.state')||'null')||{items:[],history:[],next:1};
let editing=null;
const save=()=>localStorage.setItem('list.state',JSON.stringify(st));
function commit(fn){st.history.push(JSON.stringify(st.items));fn();save();render();}
$('add').onsubmit=e=>{e.preventDefault();const t=$('text').value;if(!t.trim())return;
  commit(()=>st.items.push({id:st.next++,text:t}));$('text').value='';};
$('filter').oninput=render;
$('undo').onclick=()=>{if(!st.history.length)return;
  st.items=JSON.parse(st.history.pop());editing=null;save();render();};
$('export').onclick=()=>{const q=$('filter').value.toLowerCase();
  const esc=s=>/[",\n\r]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s;
  const rows=['text',...st.items.filter(i=>i.text.toLowerCase().includes(q)).map(i=>esc(i.text))];
  const a=$('csv');a.hidden=false;a.value=rows.join('\n');};
function render(){
  const q=$('filter').value.toLowerCase(),ul=$('items');ul.innerHTML='';
  st.items.filter(i=>i.text.toLowerCase().includes(q)).forEach(i=>{
    const li=document.createElement('li');
    const btn=(t,f)=>{const b=document.createElement('button');b.type='button';b.textContent=t;b.onclick=f;return b;};
    if(editing===i.id){
      const inp=document.createElement('input');inp.value=i.text;
      li.append(inp,btn('Save',()=>{const v=inp.value;editing=null;
        if(v.trim()&&v!==i.text)commit(()=>i.text=v);else render();}),
        btn('Cancel',()=>{editing=null;render();}));
    }else{
      const s=document.createElement('span');s.textContent=i.text;
      li.append(s,' ',btn('Edit',()=>{editing=i.id;render();}),
        btn('Delete',()=>commit(()=>st.items=st.items.filter(x=>x!==i))));
    }
    ul.append(li);});
  $('undo').disabled=!st.history.length;
}
render();
