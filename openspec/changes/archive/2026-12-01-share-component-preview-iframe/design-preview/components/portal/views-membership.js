import {publicHeader,brand,heading,link,button,pill,alert,stat,dialog,submit,check,table,empty,icon,esc} from './ui.js';
import {refundStatuses} from './data.js';
export const plans=[{id:'free',name:'免费版',price:0,annual:0,projects:2,storage:'256 MiB',description:'把第一个想法，分享给大家。'},{id:'pro',name:'专业版',price:29,annual:290,projects:20,storage:'2 GiB',description:'给持续创作，留出更多空间。'},{id:'studio',name:'创作版',price:79,annual:790,projects:50,storage:'10 GiB',description:'让多个项目，都能从容推进。'}];
const facts=rows=>`<dl class="detail-list">${rows.map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
export function planCards({annual=false,publicPage=false}={}){return `<div class="plan-grid">${plans.map((p,i)=>`<article class="panel plan-card ${i===1?'featured':''}" data-review-id="portal-plan-${p.id}"><div class="plan-card-top">${i===1?pill('为持续创作而设','success'):pill(i===0?'轻松开始':'更多创作空间')}<h2>${p.name}</h2><p class="muted">${p.description}</p><div class="plan-price"><strong>¥${annual?p.annual:p.price}</strong><span>/${annual?'年':'月'}</span></div>${annual&&i?`<small class="muted">按年支付并自动续费 · 相比月付省 ¥${p.price*12-p.annual}</small>`:'<small class="muted">'+(i?'按月支付 · 自动续费':'无需付款 · 持续可用')+'</small>'}</div><ul class="plan-features"><li>${icon('check')} ${p.projects} 个项目</li><li>${icon('check')} ${p.storage} 托管空间</li><li>${icon('check')} 匿名评审与实时同步</li><li>${icon('check')} 有限设计历史与逐项验收</li></ul>${publicPage?link(i?'选择'+p.name:'免费开始','account-register','default','button '+(i===1?'primary':'secondary')+' full'):i?`<button class="button ${i===1?'primary':'secondary'} full" data-action="select-plan:${p.id}:${annual?'annual':'monthly'}">选择${p.name}</button>`:link('当前免费权益','console-projects','default','button secondary full')}</article>`).join('')}</div>`}
export function pricing(model){const annual=model.scene==='annual';return `${publicHeader()}<main id="main-content" class="pricing-page"><div class="pricing-heading"><p class="eyebrow">从一个好想法，到更多可能</p><h1>让创作，多一点空间。</h1><p class="muted">免费开始。需要更多项目时，选择适合你的会员。</p><nav class="billing-switch" aria-label="订阅周期">${link('按月','site-pricing','default',!annual?'active':'')}${link('按年 · 更划算','site-pricing','annual',annual?'active':'')}</nav></div>${planCards({annual,publicPage:true})}<div class="membership-footnotes"><p>所有套餐均支持匿名评审。项目名额包含已结束但尚未删除的项目。</p><p>付费订阅经确认后按所选周期自动续费，可随时关闭。到期超额时保留已有项目，只限制新增分配。</p></div><section class="panel padded pricing-faq"><h2>更多项目，不增加评审门槛。</h2><p>你订阅会员，获得更多项目与容量；评审者打开链接后，可使用已登录的账号或取名参与。</p>${link('查看首次分享步骤 '+icon('arrow'),'site-guide','default','text-link')}</section></main><footer class="site-footer"><span>如意设计 · 小爱好出品</span>${link('返回首页','site-home')}</footer>`}
export function membership(model){const chosen=plans.find(p=>p.id===model.selectedPlan)??plans[1],amount=model.annual?chosen.annual:chosen.price,cycle=model.annual?'年付':'月付';const s=model.scene,paid=['active','paid','cancel','cancelled','renew','renewal-failed'].includes(s),expired=s==='expired',renewalOff=s==='cancelled'||s==='renew',endDate=model.annual?'2027年11月15日':'2026年12月15日';let out=heading('SPACE FOR YOUR NEXT IDEA','我的会员','选一份刚好适合的空间，把精力留给创作。',link('查看订单','console-orders','default','button secondary'));
 if(s==='paid')out+=alert('付款已确认，'+chosen.name+'已生效',`${chosen.projects} 个项目名额与 ${chosen.storage} 空间已到账，有效至 ${model.annual?'2027年11月15日':'2026年12月15日'}。`,'success');
 if(s==='renewal-failed')out+=alert('自动续费扣款未成功',`当前权益仍可使用至 ${endDate}。请前往支付服务更新付款方式；扣款未成功时，期满将回到免费版。`,'warning');
 if(expired)out+=alert('专业版已到期，当前项目超过免费额度','现有 3 个项目保留，评审与同步继续。续费后即可继续新增项目。','warning');
 out+=`<section class="membership-summary panel" data-review-id="portal-member-summary"><div><p class="eyebrow">当前权益</p><h2>${paid?chosen.name:'免费版'} ${pill(renewalOff?'到期不续费':paid?'生效中':expired?'已回到免费版':'免费','success')}</h2><p class="muted">${paid?`有效至 ${endDate} · ${renewalOff?'已关闭自动续费':'自动续费已开启'}`:'免费权益持续可用，按需升级。'}</p>${paid?`<div class="heading-actions">${renewalOff?button('开启自动续费','renew-membership','primary'):button('关闭自动续费','cancel-membership')}${s==='renewal-failed'?button('更新付款方式','update-payment-method','primary'):''}</div>`:pill('评审者无需购买会员')}</div><div class="membership-allowance">${stat('项目名额',paid?'3 / '+chosen.projects:expired?'3 / 2':'2 / 2',paid?'还可新增 '+(chosen.projects-3)+' 个项目':'升级后可新增更多项目')}${stat('托管空间',paid?'44.6 MiB / '+chosen.storage:'44.6 / 256 MiB','包含保留历史与评审数据')}</div></section>`;
 if(['pending','confirming','failed'].includes(s)){out+=`<section class="panel padded payment-state" data-review-id="portal-payment-status"><span class="status-symbol">${icon(s==='failed'?'close':'history')}</span><h2>${s==='pending'?'等待完成付款':s==='confirming'?'正在确认付款结果':'付款未完成'}</h2><p class="muted">${s==='pending'?'请在支付页面完成付款。当前会员权益保持不变。':s==='confirming'?'收到支付通知后核验订单，确认前不会增加权益，请勿重复付款。':'当前权益未改变。可重试同一订单或返回选择套餐。'}</p>${facts([['订单','ord_20261115_1042'],['套餐',chosen.name+' · '+cycle],['应付金额',`¥${amount}.00`],['支付方式','第三方安全支付']])}<div class="heading-actions">${button(s==='failed'?'重新支付此订单':s==='pending'?'前往付款':'刷新付款状态',s==='confirming'?'refresh-payment':'pay-order','primary')}${link('订单详情','console-orders','pending','button secondary')}</div></section>`;return out;}
 out+=`<div class="section-heading" style="margin:30px 0 18px"><div><p class="eyebrow">给接下来的创作</p><h2 style="font-size:23px">选择你的会员</h2></div><nav class="billing-switch">${button('按月','billing-monthly',!model.annual?'primary':'quiet')}${button('按年','billing-annual',model.annual?'primary':'quiet')}</nav></div>${planCards({annual:model.annual})}<div class="membership-footnotes"><p>付费订阅到期时按所选周期自动续费。可在此关闭自动续费，当前权益保留到期末。</p><p>到期或降低套餐不删除已有内容；超额时只限制新增分配，查看、评审、同步和清理继续可用。</p></div>`;
 if(s==='checkout')out+=dialog('确认你的会员订阅','首次付款前，确认套餐和自动续费方式。',facts([['套餐',chosen.name],['项目 / 容量',`${chosen.projects} 个项目 / ${chosen.storage}`],['订阅周期',model.annual?'1 年':'1 个月'],['本次应付',`<strong>¥${amount}.00</strong>`],['生效规则','首次付款核验成功后生效'],['续费扣款',`到期自动续费，每${model.annual?'年':'月'} ¥${amount}.00，可随时关闭`]])+check('subscription-confirm','我同意按此金额和周期自动续费。'),submit('确认订单并付款','data-danger-submit disabled'),{form:'subscribe'});
 if(s==='renew')out+=dialog('开启自动续费？','当前权益仍可使用至期末。开启后，下一周期由支付服务扣款。',facts([['预计扣款日',endDate],['续费金额',`¥${amount}.00 / ${model.annual?'年':'月'}`]])+check('renewal-confirm','我同意按此金额和周期自动续费。'),submit('确认开启自动续费','data-danger-submit disabled'),{form:'resume-subscription',closeScene:'cancelled'});
 if(s==='cancel')out+=dialog('关闭自动续费？',`当前${chosen.name}仍可使用至 ${endDate}。`,alert('期末回到免费权益','关闭后将在期末停止扣款。已有项目与评审保留，超出免费额度时不能新增。','warning')+check('cancel-confirm','我已了解期末权益变化。'),submit('确认关闭自动续费','data-danger-submit disabled'),{form:'cancel-subscription',closeScene:'active'});
 return out;
}
export function orders(model){
 const selected=plans.find(p=>p.id===model.selectedPlan)??plans[1],cycle=model.annual?'年付':'月付',amount=model.annual?selected.annual:selected.price;
 const s=model.scene;
 const pending=s==='pending';
 const refund=refundStatuses[s];
 const status=refund??refundStatuses[model.orderRefundState]??[pending?'待付款':'已支付',pending?'sand':'success'];
 let out=heading('YOUR MEMBERSHIP RECORDS','我的订单','查看订阅、支付和退款记录。',link('我的会员','console-membership','active','button secondary'));
 if(s==='empty')return out+`<section class="panel">${empty('还没有订阅订单','免费会员可以直接从本地开始分享。',link('查看会员套餐','console-membership','default','button primary'))}</section>`;
 const actions=pending?link('继续付款','console-membership','pending','button primary'):link('申请退款','console-orders','refund-request','button secondary');
 out+=`<section class="panel">${table(['订单','套餐 / 周期','金额','时间','状态','操作'],[['ord_20261115_1042',selected.name+' · '+cycle,`¥${amount}.00`,'2026-11-15 10:32',pill(...status),pending?link('查看详情','console-orders','pending','button secondary'):button('查看详情','order-detail')]])}</section>`;
 const details=facts([['状态',pill(...status)],['成交套餐',selected.name+' · '+cycle+' · 版本 3'],['项目 / 容量',selected.projects+' 个项目 / '+selected.storage],['订单金额',`¥${amount}.00 CNY`],['权益有效期',pending?'付款确认后生效':model.annual?'2026-11-15 至 2027-11-15':'2026-11-15 至 2026-12-15'],['续费规则',s==='refunded'?'已关闭自动续费':'按订阅周期自动续费，可在「我的会员」关闭']]);
 if(s==='refund-request'){
  const body=facts([['订阅订单','ord_20261115_1042'],['申请金额',`¥${amount}.00 CNY`]])+alert('提交后可查看审核进度','退款确认后原路退回。对应订阅权益和续费状态将在退款成功后更新。')+`<div class="field"><label for="refund-reason">退款原因</label><textarea id="refund-reason" name="refund-reason" maxlength="500" required></textarea></div>`;
  return out+dialog('申请退款','ord_20261115_1042',body,submit('提交退款申请'),{form:'request-refund',closeScene:'detail'});
 }
 if(refund){
  const reason=model.refundReason||'订阅后未使用，申请退款。';
  const messages={
   'refund-requested':'已提交申请。运营人员审核后会在订单中更新结果。',
   'refunding':'已交由支付服务处理。请在订单中查看到账结果。',
   'refunded':'已确认原路退款，对应订阅权益与自动续费已结束，已有项目和评审保留。',
   'refund-rejected':'退款申请未通过。此笔订单的会员权益保持不变。',
   'refund-failed':'支付服务尚未退款成功，会员权益保持不变。请等待运营更新处理结果。'
  };
  const reasonLabel=s==='refund-rejected'?facts([['未通过原因',esc(model.refundRejection||'此订单暂不符合退款条件。')]]):'';
  return out+`<section class="panel padded" aria-label="退款详情"><h2>退款进度</h2>${alert(status[0],messages[s],status[1])}${facts([['退款金额',`¥${amount}.00 CNY`],['申请原因',esc(reason)]])}${reasonLabel}</section>`;
 }
 if(s==='detail'||pending)out+=dialog('订阅订单','ord_20261115_1042',details,actions,{form:'noop'});
 return out;
}
