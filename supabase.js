/* Northpharm - conexión Supabase y registro de uso Gemini */
'use strict';

const USAGE_KEY='np_gemini_usage_v1';
const EMPLOYEE_KEY='np_gemini_employee_v1';
const EMPLOYEES=['Dai','Mauro','Yasmín'];
const LOG_TABLE='GeminiUsage';
function currentEmployee(){return LS(EMPLOYEE_KEY);}
function usageData(){try{return JSON.parse(localStorage.getItem(USAGE_KEY)||'{}')}catch(e){return {}}}
function updateUsageUI(){
 const u=usageData(),today=new Date().toLocaleDateString('en-CA');
 const day=u.day===today?u:{day:today,today:0,quota:0,last:''};
 $('usageToday').textContent=day.today||0;$('usageQuota').textContent=day.quota||0;
 $('usageLast').textContent=day.last||'Todavía no se realizaron solicitudes en este navegador.';
}
async function logCentralUsage(kind,detail=''){
 const employee=currentEmployee();if(!employee)return;
 try{await fetch(`${SUPABASE_URL}/rest/v1/${LOG_TABLE}`,{method:'POST',headers:{apikey:SUPABASE_ANON_KEY,Authorization:`Bearer ${SUPABASE_ANON_KEY}`,'Content-Type':'application/json',Prefer:'return=minimal'},body:JSON.stringify({employee,event_type:kind,detail:String(detail||'').slice(0,250)})});}catch(e){}
}
function recordUsage(kind,detail=''){
 const today=new Date().toLocaleDateString('en-CA');let u=usageData();
 if(u.day!==today)u={day:today,today:0,quota:0,last:''};
 if(kind==='request')u.today=(u.today||0)+1;if(kind==='quota')u.quota=(u.quota||0)+1;
 if(detail)u.last=detail;try{localStorage.setItem(USAGE_KEY,JSON.stringify(u))}catch(e){}
 updateUsageUI();logCentralUsage(kind,detail);
}
async function refreshEmployeeUsage(){
 const body=$('employeeUsageBody');if(!body)return;
 try{
  const since=new Date();since.setHours(0,0,0,0);
  const params=new URLSearchParams({select:'employee,event_type,created_at',created_at:`gte.${since.toISOString()}`,order:'created_at.desc',limit:'5000'});
  const r=await fetch(`${SUPABASE_URL}/rest/v1/${LOG_TABLE}?${params}`,{headers:{apikey:SUPABASE_ANON_KEY,Authorization:`Bearer ${SUPABASE_ANON_KEY}`}});
  if(!r.ok)throw Error('No se pudo leer el registro compartido');
  const rows=await r.json();const stats=Object.fromEntries(EMPLOYEES.map(n=>[n,{requests:0,quota:0}]));
  rows.forEach(x=>{if(!stats[x.employee])return;if(x.event_type==='request')stats[x.employee].requests++;if(x.event_type==='quota')stats[x.employee].quota++;});
  body.innerHTML='';EMPLOYEES.forEach(n=>{const tr=document.createElement('tr');[n,stats[n].requests,stats[n].quota].forEach(v=>{const td=document.createElement('td');td.textContent=v;tr.appendChild(td)});body.appendChild(tr)});
 }catch(e){body.innerHTML='<tr><td colspan="3">No se pudo cargar el registro. Revisá la configuración de Supabase.</td></tr>';}
}

// Base maestra alojada en Supabase. La aplicación consulta solo los códigos detectados en la factura.
const SUPABASE_URL='https://rbzavsmizmeynspfjyph.supabase.co';
const SUPABASE_ANON_KEY='sb_publishable_AY2hEtguJOqriAasstSR8Q_fa0_HhHp';
const SUPABASE_TABLE='Northpharm';
const SUPABASE_COLUMNS={barcode:'barras', internal:'código', description:'descripción'};
function digits(v){return String(v??'').replace(/\D/g,'');}
async function enrichWithMasterData(F,S){
  const barcodes=[...new Set(F.map(item=>digits(item.codigo_barras||item.codigo)).filter(Boolean))];
  const master=new Map();
  const duplicate=new Set();
  for(let start=0;start<barcodes.length;start+=80){
    const batch=barcodes.slice(start,start+80);
    const params=new URLSearchParams();
    params.set('select',[SUPABASE_COLUMNS.barcode,SUPABASE_COLUMNS.internal,SUPABASE_COLUMNS.description].join(','));
    params.set(SUPABASE_COLUMNS.barcode,`in.(${batch.join(',')})`);
    const url=`${SUPABASE_URL}/rest/v1/${encodeURIComponent(SUPABASE_TABLE)}?${params.toString()}`;
    const response=await fetch(url,{headers:{apikey:SUPABASE_ANON_KEY,Authorization:`Bearer ${SUPABASE_ANON_KEY}`}});
    if(!response.ok){let detail='';try{detail=await response.text()}catch(e){};throw Error(`No se pudo consultar la base Northpharm en Supabase (HTTP ${response.status}). ${detail.slice(0,350)}. Revisá que exista una política RLS de lectura (SELECT) para la tabla Northpharm y que los nombres de columnas coincidan.`);}
    const rows=await response.json();
    const grouped=new Map();
    for(const row of rows){
      const barcode=digits(row[SUPABASE_COLUMNS.barcode]);
      if(!barcode)continue;
      if(!grouped.has(barcode))grouped.set(barcode,[]);
      grouped.get(barcode).push({codigo:String(row[SUPABASE_COLUMNS.internal]??'').trim(),descripcion:String(row[SUPABASE_COLUMNS.description]??'').trim()});
    }
    for(const [barcode,items] of grouped){
      const distinct=[...new Map(items.map(x=>[`${x.codigo}|${x.descripcion}`,x])).values()];
      const codes=new Set(distinct.map(x=>x.codigo));
      if(codes.size>1){duplicate.add(barcode);continue;}
      master.set(barcode,distinct[0]);
    }
  }
  for(const item of F){
    const barcode=digits(item.codigo_barras||item.codigo);
    item.codigo_barras=barcode||null;
    const hit=barcode?master.get(barcode):null;
    item.codigo_interno_maestro=hit?.codigo||null;
    item.descripcion_maestra=hit?.descripcion||null;
    item.codigo_barras_duplicado=!!(barcode&&duplicate.has(barcode));
  }
  for(const item of S){item.codigo_interno_sifaco=cleanText(String(item.codigo??'')).replace(/\\.0$/,'')||null;}
}

