// Explicit English controls, independent of the browser's native date locale.
export function mountEnglishDatePicker(host,input){
  const months=['January','February','March','April','May','June','July','August','September','October','November','December'];
  host.style.cssText='display:flex;gap:6px;align-items:center;flex-wrap:nowrap;min-width:0';
  const make=(label,items)=>{const select=document.createElement('select');select.setAttribute('aria-label',label);select.style.cssText='flex:1 1 0;min-width:0;width:0;padding-left:8px;padding-right:18px';select.add(new Option(label,''));for(const [value,text] of items)select.add(new Option(text,value));host.append(select);return select;};
  const month=make('Month',months.map((name,i)=>[String(i+1),name]));
  const day=make('Day',[]);
  const year=make('Year',[]);
  const clear=document.createElement('button');clear.type='button';clear.textContent='Clear';clear.setAttribute('aria-label','Clear move-in date');clear.style.cssText='flex:0 0 auto;width:auto;min-width:0;background:none;border:0;color:inherit;padding:4px;font:inherit;font-size:12px;white-space:nowrap';host.append(clear);
  const years=(selected)=>{year.length=1;const current=new Date().getFullYear();for(let y=current-1;y<=Math.max(current+10,Number(selected)||0);y++)year.add(new Option(String(y),String(y)));};
  const days=(selected)=>{const count=month.value?new Date(Number(year.value)||2000,Number(month.value),0).getDate():31;day.length=1;for(let d=1;d<=count;d++)day.add(new Option(String(d),String(d)));day.value=Number(selected)<=count?selected:'';};
  const sync=()=>{const [y,m,d]=input.value.split('-');years(y);year.value=y||'';month.value=m?String(Number(m)):'';days(d?String(Number(d)):'');};
  const commit=()=>{days(day.value);descriptor.set.call(input,year.value&&month.value&&day.value?`${year.value}-${month.value.padStart(2,'0')}-${day.value.padStart(2,'0')}`:'');input.dispatchEvent(new Event('change',{bubbles:true}));};
  [month,day,year].forEach(select=>select.addEventListener('change',commit));
  clear.addEventListener('click',()=>{input.value='';sync();input.dispatchEvent(new Event('change',{bubbles:true}));});
  // Existing filter synchronization writes directly to the hidden ISO input.
  const descriptor=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  Object.defineProperty(input,'value',{get(){return descriptor.get.call(this);},set(value){descriptor.set.call(this,value);sync();}});
  sync();
}
