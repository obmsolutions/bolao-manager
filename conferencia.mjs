// OBM Bolão Manager v1.18 — processamento local, sem gravações no banco.
export const VERSION='1.18';
const fmt=n=>String(n).padStart(2,'0');
const fail=m=>{throw Error(m)};
const norm=s=>String(s).normalize('NFC').replace(/\s+/g,' ').replace(/R \$/g,'R$').replace(/Mega - Sena/gi,'Mega-Sena').trim();
const BR='(?:\\d{1,3}(?:\\.\\d{3})+|\\d+)(?:,\\d{2})?';
export function cents(s){const v=String(s).replace(/\./g,'').replace(',','.'); if(!/^\d+(?:\.\d{2})?$/.test(v))fail('Valor monetário inválido.');const n=Math.round(Number(v)*100);if(!Number.isSafeInteger(n))fail('Valor fora dos limites.');return n}
export async function sha256(bytes){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('')}
export function numbers(s,n){const a=String(s).trim().split(/\s+/);if(a.length!==n||a.some(v=>!/^\d{1,2}$/.test(v)||+v<1||+v>60)||new Set(a.map(Number)).size!==n)fail('Informe '+n+' dezenas distintas de 01 a 60, separadas por espaços.');return a.map(Number)}
export function groupLines(items){const lines=[];for(const i of items){if(!i.str?.trim())continue;const x=i.transform[4],y=i.transform[5];let l=lines.find(l=>Math.abs(l.y-y)<1.8);if(!l){l={y,items:[]};lines.push(l)}l.items.push({x,s:i.str})}return lines.sort((a,b)=>b.y-a.y).map(l=>norm(l.items.sort((a,b)=>a.x-b.x).map(i=>i.s).join(' ')))}
let pdfPromise;
async function pdfEngine(){if(!pdfPromise)pdfPromise=import('./vendor/pdfjs/pdf.min.mjs').then(pdf=>{pdf.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.min.mjs',import.meta.url).href;return pdf});return pdfPromise}
export async function readPdf(bytes){const pdf=await pdfEngine(),task=pdf.getDocument({data:new Uint8Array(bytes.slice(0)),isEvalSupported:false,stopAtErrors:true});let d;try{d=await task.promise;const pages=[];for(let p=1;p<=d.numPages;p++){let v=await d.getPage(p);let t=await v.getTextContent();const lines=groupLines(t.items);if(!lines.length)fail('Página '+p+' sem texto legível; não é permitido presumir dezenas.');pages.push(lines)}return pages}finally{await task.destroy()}}
function capture(text,re,label){let a=[...text.matchAll(new RegExp(re,'gi'))].map(m=>m[1]);if(!a.length||new Set(a).size!==1)fail(label+' ausente ou divergente.');return a[0]}
function moneyField(text,label){return cents(capture(text,label+'\\s*:\\s*R\\$\\s*('+BR+')',label))}
export function parseGames(pages,config){
 const text=pages.flat().join('\n');
 const purchase=capture(text,'Número da Compra\\s*:\\s*(\\d+)','Número da compra');
 const id=capture(text,'(?:^|\\n)ID\\s*:\\s*(\\d+)','ID da compra');
 const purchaseDate=capture(text,'Data da Compra\\s*:\\s*(\\d{2}/\\d{2}/\\d{4})','Data da compra');
 const purchaseTime=capture(text,'Hora da Compra\\s*:\\s*(\\d{2}:\\d{2}:\\d{2})','Hora da compra');
 const status=capture(text,'Situação da Compra\\s*:\\s*([^\\n]+)','Situação da compra');
 if(!/Mega-Sena/i.test(text)||!/^\d+$/.test(String(config.contest)))fail('Modalidade ou concurso incompatível.');
 const total=moneyField(text,'Total da Compra'),effective=moneyField(text,'Total de Apostas Efetivadas'),pending=moneyField(text,'Total de Apostas em Processamento');
 if(total!==effective||pending!==0||effective<=0)fail('Compra com valores não efetivados ou em processamento.');
 for(const label of ['Total Devolvido ao Meio de Pagamento','Em Devolução ao Meio de Pagamento'])if(moneyField(text,label)!==0)fail('Compra com devolução.');
 const rows=[],pageCounts=[];
 const rowRE=new RegExp('^((?:\\d{2} ){'+(config.numbers_per_game-1)+'}\\d{2}) (\\d+) (Efetivada) R\\$\\s*('+BR+')$','i');
 pages.forEach((lines,i)=>{let count=0;for(const line of lines){
   const m=line.match(rowRE);
   if(m){const nums=numbers(m[1],config.numbers_per_game),value=cents(m[4]);if(m[2]!==String(config.contest)||value!==config.ticket_cents)fail('Concurso ou valor divergente na página '+(i+1)+'.');rows.push({nums,contest:m[2],status:'Efetivada',value,page:i+1,line:++count});}
   else if(/(?:^\d{2}\s+\d{2}\s+\d{2}|\bEfetivada\b|\bNão Efetivada\b)/i.test(line))fail('Linha de aposta não reconhecida na página '+(i+1)+': confira o PDF original.');
 }
 if(!count&&!lines.some(x=>/Número da Compra|Total da Compra|Total de Apostas Efetivadas/i.test(x)))fail('Página '+(i+1)+' não reconhecida no registro de jogos.');
 pageCounts.push(count);
 });
 if(!rows.length||rows.reduce((a,r)=>a+r.value,0)!==effective)fail('Soma das apostas extraídas difere do total oficial da compra.');
 return {purchase,id,purchaseDate,purchaseTime,status,total,rows,pageCounts,conflict:!/^efetivad[ao]$|^pag[ao]$|^concluíd[ao]$/i.test(status)||/Aguardando\s+Pagamento/i.test(text.replace(/\n/g,' '))};
}
export function parsePayment(pages){const text=pages.flat().join('\n');if(!/Comprovante de Pagamento/i.test(text)||!/CAIXA ECON[ÔO]MICA FEDERAL/i.test(text)||/pagamento (?:pendente|recusado|cancelado)|agendado/i.test(text))fail('Comprovante de pagamento não reconhecido ou não concluído.');
 const id=capture(text,'Identificador da transação\\s*:?\\s*(\\d+)','Identificador do pagamento');
 const total=cents(capture(text,'(?:^|\\n)Total\\s*:\\s*R\\$\\s*('+BR+')','Total do pagamento'));
 return {id:id.replace(/^0+/,''),total};
}
export function reconcile(docs,payments,expected,b){
 const ids=new Set(),buys=new Set(),hashes=new Set(),rows=[];
 for(const d of docs){if(ids.has(d.id)||buys.has(d.purchase)||hashes.has(d.hash))fail('Compra ou documento duplicado.');ids.add(d.id);buys.add(d.purchase);hashes.add(d.hash);
 const match=payments.filter(p=>p.id===d.id.replace(/^0+/,''));if(match.length!==1||match[0].total!==d.total)fail('Comprovante ausente, duplicado ou com valor divergente para uma compra.');
 for(const r of d.rows)rows.push({...r,doc:docs.indexOf(d)+1,n:rows.length+1});}
 if(payments.length!==docs.length||new Set(payments.map(p=>p.hash)).size!==payments.length)fail('Há comprovantes duplicados ou sem vínculo com os registros.');
 if(!Number.isSafeInteger(expected.games)||expected.games<=0||rows.length!==expected.games||rows.reduce((s,r)=>s+r.value,0)!==expected.games*b.ticket_cents||expected.confirmedValue!==expected.games*b.ticket_cents)fail('Quantidade de jogos ou valor diverge das cotas confirmadas.');
 return rows;
}
function choose(n,k){if(k<0||k>n)return 0;let v=1;for(let i=1;i<=k;i++)v=v*(n-i+1)/i;return Math.round(v)}
export function results(rows,draw){const counts=Array(7).fill(0),prizes=[0,0,0];const detail=rows.map(r=>{const hits=r.nums.filter(n=>draw.includes(n));counts[hits.length]++;for(let k=4;k<=6;k++)prizes[k-4]+=choose(hits.length,k)*choose(r.nums.length-hits.length,6-k);return {...r,hits}});if(counts.reduce((a,v)=>a+v,0)!==rows.length)fail('Resumo inconsistente.');return {counts,prizes,detail}}
const checklist=['Confirmei as dezenas, o concurso e a data no resultado oficial da Caixa.','Comparei TODAS as linhas extraídas, na ordem, com todas as páginas do registro original.','Conferi a efetivação da compra no canal oficial e os comprovantes de pagamento vinculados.','Conferi novamente cada jogo com quatro ou mais acertos no registro oficial (se houver).','Autorizo a emissão deste relatório de conferência, sem declaração de prêmio pago.'];
export async function openConference(ctx){
 const {b,expected,load,refresh,openFile,pdfLib,save,money,esc,dt,drawDateTime}=ctx;
 const dialog=document.createElement('dialog');dialog.className='conf-dialog';document.body.append(dialog);dialog.onclose=()=>dialog.remove();
 dialog.innerHTML='<div class="cardhead"><h2>Conferência de jogos</h2><button class="btn" id="cfClose">Fechar</button></div><p>'+esc(b.name)+' · Concurso '+esc(b.contest)+' · '+esc(drawDateTime(b))+'</p><div id="cfbody"></div>';dialog.showModal();
 const $=id=>dialog.querySelector('#'+id),body=$('cfbody');$('cfClose').onclick=()=>dialog.close();
 const error=e=>{if(dialog.open)body.innerHTML='<div role="alert" class="notice err"><b>Emissão bloqueada</b><p>'+esc(e.message||String(e))+'</p></div><button class="btn" id="retry">Tentar novamente</button>';$('retry')?.addEventListener('click',()=>{dialog.close();ctx.restart()})};
 try{
 body.textContent='Lendo anexos privados e validando compras…';
 if(!['Mega-Sena','Mega da Virada'].includes(b.modality)||!Number.isInteger(b.numbers_per_game)||b.numbers_per_game<6||b.numbers_per_game>15)fail('Modalidade não suportada nesta versão.');
 const sources=await load(b);let docs=[],payments=[];
 for(const item of sources){const hash=await sha256(item.bytes);let parsed;try{const pages=await readPdf(item.bytes);parsed=item.cat==='01-jogos'?parseGames(pages,b):parsePayment(pages)}catch(e){fail(item.name+': '+e.message)}
 (item.cat==='01-jogos'?docs:payments).push({...parsed,hash,name:item.name,item});}
 const rows=reconcile(docs,payments,expected,b);
 if(!dialog.open)return;
 body.innerHTML='<div class="notice"><b>Importação conciliada — conferência preliminar</b><p>'+expected.count+' participantes · '+expected.quotas+' cotas · '+rows.length+' jogos · '+money(expected.confirmedValue)+'</p></div>'+docs.map((d,i)=>'<div class="attach-group"><b>Registro '+(i+1)+'</b> · '+esc(d.name)+'<p>'+d.rows.length+' jogos · '+money(d.total)+' · '+d.pageCounts.map((n,j)=>'pág. '+(j+1)+': '+n).join(' | ')+'</p><small>Compra: '+esc(d.purchase)+' · '+esc(d.status)+'</small>'+(d.conflict?'<div class="notice err">Cabeçalho da compra não confirma conclusão. Verifique a situação final no portal oficial antes de aprovar.</div>':'')+'<button class="btn cfOriginal" data-i="'+i+'">Abrir registro original</button></div>').join('')+'<div class="field"><label for="cfDraw">Dezenas sorteadas (seis, separadas por espaços)</label><input id="cfDraw" placeholder="01 02 03 04 05 06" autocomplete="off"></div><div class="field"><label for="cfDouble">Confirme digitando novamente as seis dezenas</label><input id="cfDouble" autocomplete="off"></div><p><a href="https://loterias.caixa.gov.br/" target="_blank" rel="noopener noreferrer">Consultar resultado oficial da Caixa</a></p><button class="btn primary" id="cfCheck">Conferir jogos</button><div id="cfResult"></div>';
 body.querySelectorAll('.cfOriginal').forEach(x=>x.onclick=()=>openFile(docs[+x.dataset.i].item.bytes,docs[+x.dataset.i].name));
 let generation=0;
 for(const id of ['cfDraw','cfDouble'])$(id).oninput=()=>{generation++;$('cfResult').replaceChildren()};
 $('cfCheck').onclick=()=>{try{
 if(!b.draw_date||!b.draw_time||!Number.isFinite(Date.parse(b.draw_date+'T'+b.draw_time+'-03:00'))||Date.now()<Date.parse(b.draw_date+'T'+b.draw_time+'-03:00'))fail('Conferência disponível somente após o horário do sorteio cadastrado.');
 const draw=numbers($('cfDraw').value,6).sort((a,b)=>a-b),second=numbers($('cfDouble').value,6).sort((a,b)=>a-b);if(draw.join()!==second.join())fail('As duas digitações não coincidem.');
 const r=results(rows,draw),g=++generation;
 $('cfResult').innerHTML='<h3>Resumo preliminar</h3><div class="tablewrap"><table><thead><tr><th>Acertos</th><th>Jogos</th><th>Percentual</th></tr></thead><tbody>'+r.counts.map((n,i)=>'<tr><td>'+i+'</td><td>'+n+'</td><td>'+(100*n/rows.length).toFixed(2).replace('.',',')+'%</td></tr>').join('')+'<tr><th>Total</th><th>'+rows.length+'</th><th>100%</th></tr></tbody></table></div><p>Combinações potencialmente premiadas: '+r.prizes[0]+' quadras · '+r.prizes[1]+' quinas · '+r.prizes[2]+' senas. Valores e direito ao recebimento dependem de confirmação oficial.</p><div class="tablewrap"><table><thead><tr><th>Nº</th><th>Dezenas registradas</th><th>Acertos</th><th>Origem</th></tr></thead><tbody>'+r.detail.map(x=>'<tr><td>'+x.n+'</td><td>'+x.nums.map(n=>'<span class="'+(x.hits.includes(n)?'cf-hit':'')+'">'+fmt(n)+'</span>').join(' ')+'</td><td>'+x.hits.length+'</td><td>Reg. '+x.doc+' / p. '+x.page+' / l. '+x.line+'</td></tr>').join('')+'</tbody></table></div><h3>Validação pelo administrador</h3>'+checklist.map((v,i)=>'<label class="cf-check"><input type="checkbox" data-check="'+i+'"> '+esc(v)+'</label>').join('')+'<button class="btn primary" id="cfEmit" disabled>Emitir PDF definitivo</button><div id="cfMsg" role="status"></div>';
 const checks=[...body.querySelectorAll('[data-check]')],emit=$('cfEmit');checks.forEach(x=>x.onchange=()=>emit.disabled=!checks.every(c=>c.checked));
 emit.onclick=async()=>{emit.disabled=true;checks.forEach(x=>x.disabled=true);$('cfMsg').textContent='Revalidando fontes e cadastros…';try{
 if(!checks.every(c=>c.checked)||g!==generation)fail('A confirmação foi modificada.');
 const now=await refresh(b);if(now.signature!==expected.signature)fail('Cadastros ou configuração do bolão mudaram. Reinicie a conferência.');
 const fresh=await load(b),original=sources.map(x=>x.cat+'/'+x.name);if(fresh.length!==sources.length||fresh.some((x,i)=>x.cat+'/'+x.name!==original[i]))fail('Anexos modificados. Reinicie a conferência.');
 const hashes=await Promise.all(fresh.map(x=>sha256(x.bytes)));if(hashes.some((h,i)=>h!==[...docs,...payments].find(d=>d.item===sources[i]).hash))fail('Conteúdo dos anexos modificado.');
 if(!dialog.open||g!==generation)fail('Conferência encerrada ou alterada.');
 const lib=await pdfLib();const bytes=await makeReport(lib,{b,expected,docs,payments,r,draw,money,drawDateTime,dt});if(!dialog.open||g!==generation)fail('Conferência alterada durante emissão.');
 save(bytes,'Conferencia_'+b.contest+'.pdf');$('cfMsg').textContent='PDF definitivo gerado. Confira-o antes de compartilhar.';
 }catch(e){if(dialog.open&&g===generation)$('cfMsg').textContent='Emissão bloqueada: '+e.message}finally{if(dialog.open&&g===generation){checks.forEach(x=>x.disabled=false);emit.disabled=!checks.every(c=>c.checked)}}};
 }catch(e){$('cfResult').textContent='Conferência bloqueada: '+e.message}};
 }catch(e){error(e)}
}
export async function makeReport(lib,{b,expected,docs,payments,r,draw,money,drawDateTime,dt}){
 const pdf=await lib.PDFDocument.create(),font=await pdf.embedFont(lib.StandardFonts.Helvetica),bold=await pdf.embedFont(lib.StandardFonts.HelveticaBold),green=lib.rgb(.07,.36,.25),ink=lib.rgb(.13,.2,.18),gray=lib.rgb(.91,.95,.92);
 const W=595.28,H=841.89,M=35;let page,y;const stamp=dt(new Date().toISOString());
 function t(s,x,top,size=10,f=font,color=ink){s=String(s).replace(/[\u0000-\u001f]/g,' ');if(x+f.widthOfTextAtSize(s,size)>W-M+.01||top+size>H-34)fail('Conteúdo fora da página.');page.drawText(s,{x,y:H-top-size,size,font:f,color})}
 function line(s,sz=10,f=font){t(s,M,y,sz,f);y+=sz+7}
 function start(){page=pdf.addPage([W,H]);y=35;page.drawRectangle({x:M,y:H-90,width:W-2*M,height:52,color:green});t('OBM Bolão Manager',M+10,44,17,bold,lib.rgb(1,1,1));t('RELATÓRIO DE CONFERÊNCIA DE JOGOS',M+10,65,11,bold,lib.rgb(1,1,1));y=105;line(b.name,12,bold);line('Concurso '+b.contest+' | '+b.modality+' | Sorteio Loteria: '+drawDateTime(b),9);line('Dezenas sorteadas: '+draw.map(fmt).join(' '),12,bold);y+=8}
 start();line('RESUMO DA CONFERÊNCIA VALIDADA PELO ADMINISTRADOR',11,bold);
 line('Participantes: '+expected.count+' | Cotas: '+expected.quotas+' | Jogos: '+r.detail.length+' | Valor: '+money(expected.confirmedValue));
 line('Jogos registrados e conferidos: '+r.detail.length+' | Jogos por cota: '+b.games_per_quota);
 r.counts.forEach((n,i)=>line(i+' acerto(s): '+n+' jogo(s)  ('+(100*n/r.detail.length).toFixed(2).replace('.',',')+'%)'));
 line('Total: '+r.detail.length+' jogos',11,bold);
 line('Combinações potencialmente premiadas',11,bold);line('Quadras: '+r.prizes[0]+' | Quinas: '+r.prizes[1]+' | Senas: '+r.prizes[2]);
 line('Não constitui comprovante de prêmio. Confirmação e valores dependem da Caixa.',9);
 line('Encerramento do Bolão: '+dt(b.deadline),9);
 line('Administrador: Orzinei Bueno | Validação: '+stamp,9);line('Fonte do resultado: canal oficial Caixa, confirmado pelo administrador.',9);
 line('Documentos de origem (SHA-256):',10,bold);
 for(let i=0;i<docs.length;i++){if(y>700)start();const d=docs[i];line('Registro '+(i+1)+' | '+d.rows.length+' jogos | '+money(d.total));line('Compra final '+d.purchase.slice(-4)+' | Data: '+d.purchaseDate+' '+d.purchaseTime,8);line(d.hash,8);line('Pagamento vinculado: '+payments.find(p=>p.id===d.id.replace(/^0+/,'')).hash,8)}
 const pageSize=24;let written=0;for(let i=0;i<r.detail.length;i+=pageSize){start();line('DETALHAMENTO DE TODOS OS JOGOS',11,bold);
 page.drawRectangle({x:M,y:H-y-19,width:W-2*M,height:19,color:gray});t('Nº',M+3,y+3,9,bold);t('Dezenas registradas',M+35,y+3,9,bold);t('Acertos',M+365,y+3,9,bold);t('Reg. / pág. / linha',M+414,y+3,9,bold);y+=23;
 for(const x of r.detail.slice(i,i+pageSize)){if(x.n!==++written)fail('Sequência de jogos inválida.');t(String(x.n),M+3,y,9);x.nums.forEach((n,j)=>t(fmt(n),M+35+j*21,y,10,x.hits.includes(n)?bold:font,x.hits.includes(n)?green:ink));t(x.hits.length,M+380,y,10,bold);t(x.doc+' / '+x.page+' / '+x.line,M+435,y,9);y+=21}
 }
 if(written!==r.detail.length||written!==expected.games)fail('Omissão na paginação.');
 const pages=pdf.getPages();pages.forEach((p,i)=>{page=p;t('OBM Bolão Manager | v1.18 | Atualização 31/12/2026 | Todos os direitos reservados',M,H-49,8);t('Página '+(i+1)+' de '+pages.length,M,H-43,8)});
 return await pdf.save();
}
