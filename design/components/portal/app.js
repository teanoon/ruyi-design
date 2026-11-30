import {pages,keys} from './data.js';
import {pricing,membership,orders} from './views-membership.js';
import {assignReviewIds,consoleShell,dialog,field,submit,button,esc} from './ui.js';
import {home,guide,auth} from './views-public.js';
import {setHomepageMemberState} from './views-home.js';
import {projectList,projectDetail,keySettings,accountSettings,reauthDialog,demoKey} from './views-console.js';
import {forbidden,overview,accountAdmin,planAdmin,subscriptions,commercialOrders,audits} from './views-admin.js';
const params=new URLSearchParams(location.search);
const retired={'console-claim':'console-membership','plugin-connection':'site-guide','admin-projects':'admin-overview','admin-keys':'admin-overview','admin-quotas':'admin-plans','admin-jobs':'admin-overview'};
const initial=params.get('screen')??'site-home';
const model={page:retired[initial]??initial,scene:params.get('state')??'default',search:'',extraProjects:[],menu:false,reauthed:false,reauth:false,pending:null,roleGranted:false};
let memberSignedIn=model.page==='site-home'&&model.scene==='signed-in';
const app=document.getElementById('portal-app');let toastTimer;
const router={'site-home':home,'site-pricing':pricing,'site-guide':guide,'console-projects':projectList,'console-project':projectDetail,'console-membership':membership,'console-orders':orders,'console-keys':keySettings,'console-account':accountSettings,'admin-overview':overview,'admin-accounts':accountAdmin,'admin-plans':planAdmin,'admin-subscriptions':subscriptions,'admin-orders':commercialOrders,'admin-audit':audits};
function toast(message){const n=document.getElementById('portal-announcement');n.hidden=false;n.textContent=message;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{n.hidden=true},4000)}
function go(page,scene='default'){if(!pages.some(p=>p[0]===page))return;if(page==='site-home'&&memberSignedIn)scene='signed-in';if(page!==model.page||page!=='admin-audit')model.search='';model.page=page;model.scene=scene;model.menu=false;model.reauth=false;model.customDialog='';const url=new URL(location.href);url.searchParams.set('screen',page);url.searchParams.set('state',scene);history.replaceState(null,'',url);render();window.scrollTo({top:0,behavior:'instant'})}
function scene(value){go(model.page,value)}

function render(){
 document.title=(pages.find(p=>p[0]===model.page)?.[1]??'如意设计')+' · 如意设计';
 let content=model.page.startsWith('account-')?auth(model):(router[model.page]??home)(model);
 if(model.page.startsWith('console-')||model.page.startsWith('admin-')||model.page==='plugin-connection')content=model.scene==='forbidden'?forbidden():consoleShell(model,content);
 app.innerHTML=content;
 if(model.page==='site-home')setHomepageMemberState(app,model.scene==='signed-in');
 assignReviewIds(app);
 if(model.reauth){app.querySelectorAll('dialog,.modal-scrim').forEach(n=>n.remove());app.insertAdjacentHTML('beforeend',reauthDialog())}
 if(model.customDialog){app.querySelectorAll('dialog,.modal-scrim').forEach(n=>n.remove());app.insertAdjacentHTML('beforeend',model.customDialog)}
 const modal=app.querySelector('dialog');if(modal){modal.removeAttribute('open');modal.showModal();modal.addEventListener('cancel',e=>{e.preventDefault();closeDialog()})}
 const auditSearch=model.page==='admin-audit'&&app.querySelector('#portal-search');
 if(auditSearch)auditSearch.value=model.search;
 if(model.menu)app.querySelector('.console-sidebar')?.classList.add('mobile-open');
 app.querySelectorAll('form').forEach(f=>{f.addEventListener('input',()=>updateConfirmation(f));f.addEventListener('change',()=>updateConfirmation(f))});
}
function updateConfirmation(form){const b=form.querySelector('[data-danger-submit]');if(!b)return;const c=form.querySelector('input[type=checkbox]');const reason=form.querySelector('[name=admin-reason]');const n=form.querySelector('[name=confirm-name]');b.disabled=!(c?.checked&&(!reason||reason.value.trim().length>0)&&(!n||n.value==='山野拾光 · 品牌官网'))}
function closeDialog(){
 if(model.reauth){model.reauth=false;model.pending=null;render();return}
 scene(app.querySelector('dialog')?.dataset.closeScene||'default');
}
app.addEventListener('click',async e=>{
 const a=e.target.closest('[data-go]');if(a){e.preventDefault();go(a.dataset.go,a.dataset.scene||'default');return}
 const t=e.target.closest('[data-action]');if(!t)return;const action=t.dataset.action;
 if(action==='close-dialog'){closeDialog();return}
 if(action==='menu'){model.menu=!model.menu;app.querySelector('.console-sidebar')?.classList.toggle('mobile-open',model.menu);t.setAttribute('aria-expanded',String(model.menu));return}
 if(action==='admin-order-detail'&&['pending','failed'].includes(model.scene)){
  scene(model.scene);
  return;
 }
 const transitions={'create-key':['console-keys','create'],'create-first-key':['console-keys','create'],'end-share':['console-project','ending'],'delete-project':['console-project','delete'],'delete-ended-project':['console-project','ended-delete'],'change-password':['console-account','password'],'retry-projects':['console-projects','default'],'resend-email':['account-verify','sending'],'cancel-membership':['console-membership','cancel'],'renew-membership':['console-membership','renew'],'pay-order':['console-membership','confirming'],'refresh-payment':['console-membership','paid'],'order-detail':['console-orders','detail'],'edit-plan':['admin-plans','edit'],'subscription-detail':['admin-subscriptions','detail'],'admin-order-detail':['admin-orders','detail']};
 if(transitions[action]){go(...transitions[action]);return}
 if(action==='audit-filter'){
  scene(model.scene==='filtered'?'default':'filtered');
  app.querySelector('[data-action=audit-filter]').focus();
  return;
 }
 if(action==='refresh-refund'||action==='retry-refund'){
  model.adminRefundState=action==='refresh-refund'?'refunded':'refunding';
  scene(model.adminRefundState);
  return;
 }
 if(action==='order-detail'&&model.orderRefundState){scene(model.orderRefundState);return}
 if(action==='update-payment-method'){
  model.customDialog=dialog('更新付款方式','付款方式由支付服务管理。更新后可重试续费，现有权益保留到期末。','',button('返回','close-dialog','primary'),{closeScene:'renewal-failed'});
  render();
  return;
 }
 if(action.startsWith('account-detail:')){model.selectedAccount=action.split(':')[1];scene('detail');return}
 if(action.startsWith('select-plan:')){const [,plan,cycle]=action.split(':');model.selectedPlan=plan;model.annual=cycle==='annual';go('console-membership','checkout');return}
 if(action==='billing-annual'||action==='billing-monthly'){model.annual=action==='billing-annual';render();return}
 if(action.startsWith('revoke-key:')){model.revokedKey=keys.find(key=>key[0]===action.slice(11));scene('revoke');return}
 if(action==='copy-key'||action==='copy-install'||action==='copy-invite'){const text=action==='copy-key'?demoKey:action==='copy-install'?'npx @littlehobby/ruyi-design mcp':'https://ruyi.example.test/review/field-notes';try{await navigator.clipboard.writeText(text);toast('已复制'+(action==='copy-key'?' Key':'内容'))}catch{toast('当前浏览器无法直接复制，请手动选择内容。')}return}
 if(action==='logout'){if(model.page.startsWith('console-'))memberSignedIn=false;go('account-login');toast('已退出。已有在线分享不会因此结束。');return}
 if(action==='rename-project'){model.customDialog=dialog('重命名项目','不会改变分享链接、评论或项目身份。',field('rename-project-name','项目名称',{value:'山野拾光 · 品牌官网'}),submit('保存名称'),{form:'rename-project'});render();return}
 if(action==='open-review'){const url=new URL(location.href);url.pathname=url.pathname.replace(/portal\.html$/,'team-review.html');url.searchParams.delete('screen');url.searchParams.set('state','owner');location.assign(url.href);return}
 if(action==='view-history'){toast('已选择历史版本。评审中通过同一画布查看只读版本。');return}
 if(['revoke-session','revoke-other-sessions'].includes(action)){t.closest('.session-row')?.remove();toast('会话已退出，分享保持在线。');return}
 if(action==='page-next'){toast('已切换到下一页。');const p=t.closest('.pager');if(p){p.querySelector('.pill').textContent='2 / 3';p.querySelector('[data-action=page-prev]').disabled=false}return}
 if(action==='page-prev'){const p=t.closest('.pager');if(p){p.querySelector('.pill').textContent='1 / 3';t.disabled=true}return}
 if(action==='refresh-stats'||action==='refresh-jobs'){toast('统计已更新。');return}
 if(action==='account-resend'){go('account-verify');return}
});
app.addEventListener('input',e=>{if(e.target.id==='portal-search'){model.search=e.target.value;const field=e.target;const start=field.selectionStart;render();const next=app.querySelector('#portal-search');next?.focus();next?.setSelectionRange(start,start)}});
app.addEventListener('change',e=>{if(e.target.id==='portal-filter')toast('筛选条件已应用：'+e.target.value)});
app.addEventListener('submit',e=>{
 e.preventDefault();const form=e.target,data=Object.fromEntries(new FormData(form)),name=form.dataset.form;
 if(name==='reauth'){if((data['reauth-password']??'').length<4){toast('请输入账号密码以验证身份。');return}model.reauthed=true;model.reauth=false;const pending=model.pending;model.pending=null;if(pending)complete(pending.form,pending.data);else{scene('default');toast('身份验证完成。')}return}
 if(((model.page.startsWith('admin-')&&name==='publish-plan')||name==='create-key')&&!model.reauthed&&name!=='noop'){model.pending={form:name,data};model.reauth=true;render();return}
 complete(name,data);
});
function complete(name,data){
 if(name==='login'){if((data.password??'').length<8){scene('error');return}memberSignedIn=true;go('console-projects');return}
 if(name==='register'){if((data.password??'').length<12){toast('请使用至少 12 位密码。');return}go('account-register','verify-sent');return}
 if(name==='forgot-password'){go('account-recovery','sent');return}
 if(name==='reset-password'){if(data.password!==data['password-confirm']||data.password.length<12){toast('两次密码需一致，且至少 12 位。');return}go('account-recovery','success');return}
 if(name==='create-key'){go('console-keys','created');return}
 if(name==='key-done'){go('console-keys');return}
 if(name==='revoke-key'){model.revokedKeyId=model.revokedKey?.[0]??'key_mac';go('console-keys','revoked');toast('Key 已撤销。在线评审不因此结束。');return}
 if(name==='end-share'||name==='delete-project'){go('console-project',name==='end-share'?'cleaning':'ended');return}
 if(name==='save-profile'){toast('资料已保存。评论归属不会因改名改变。');return}
 if(name==='change-password'){if(data['new-password']!==data['new-password-confirm']||data['new-password'].length<12){toast('两次新密码需一致，且至少 12 位。');return}go('console-account');toast('密码已更新。');return}
 if(name==='subscribe'){go('console-membership','pending');return}
 if(name==='resume-subscription'){go('console-membership','active');return}
 if(name==='request-refund'||name==='reject-refund'){
  const reason=data[name==='request-refund'?'refund-reason':'refund-rejection']?.trim();
  if(!reason){toast('请填写原因。');return}
  if(name==='request-refund'){model.refundReason=reason;model.orderRefundState='refund-requested';scene(model.orderRefundState)}
  else {model.refundRejection=reason;model.adminRefundState='refund-rejected';scene(model.adminRefundState)}
  return;
 }
 if(name==='approve-refund'){model.adminRefundState='refunding';scene(model.adminRefundState);return}
 if(name==='cancel-subscription'){go('console-membership','cancelled');return}
 if(name==='edit-plan'){const nums=['plan-projects','plan-storage','plan-monthly','plan-annual'];if(nums.some(k=>!Number.isFinite(Number(data[k]))||Number(data[k])<=0)||!data['admin-reason']?.trim()){toast('请输入有效的正数权益、价格和操作原因。');return}model.planDraft=data;go('admin-plans','publish');return}
 if(name==='publish-plan'){go('admin-plans','saved');return}
 if(name==='rename-project'){model.customDialog='';scene('default');toast('项目名称已保存。');return}
}
window.ruyiDesignReviewState={exportState:()=>({page:model.page,scene:model.scene}),restoreState:value=>{if(value.page===model.page&&value.scene===model.scene)return true;return false}};
render();
