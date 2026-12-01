import {icon,button,link,pill,alert,field,submit,check,heading,stat,empty,table,pager,search,dialog,esc} from './ui.js';
import {accounts,audit,refundStatuses} from './data.js';
import {plans} from './views-membership.js';
const reason=()=>`<div class="field"><label for="admin-reason">操作原因</label><textarea id="admin-reason" name="admin-reason" required placeholder="记录本次商业配置变更的原因"></textarea></div>`;
const facts=rows=>`<dl class="detail-list">${rows.map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;
const privacy=()=>`<p class="privacy-caption" data-review-id="portal-operations-privacy">仅用于会员与订阅服务；账号联系方式已脱敏，客户创作内容由用户自行管理。</p>`;
export function forbidden(){return `<main id="main-content" class="forbidden"><div class="status-symbol">${icon('shield')}</div><p class="eyebrow">403 / 访问受限</p><h1>这里是商业运营工作区</h1><p>请使用独立运维身份登录。普通用户与插件 API Key 没有运营权限。</p>${link('返回我的项目','console-projects','default','button primary')}</main>`}
export function overview(model){const s=model.scene;let out=heading('GROW WITH EVERY CREATOR','运营概览','围绕会员增长与订阅体验，了解业务的每一步。',button(icon('history')+' 刷新统计','refresh-stats'));
 if(s==='error')out+=alert('部分指标暂时不可用','保留最近更新时间 10:28 的汇总数据，请稍后刷新。','warning');
 if(s==='loading')return out+`<div class="stats">${[1,2,3,4].map(()=>'<div class="stat"><div class="skeleton"></div><div class="skeleton"></div></div>').join('')}</div>`;
 out+=`<div class="stats">${stat('有效付费会员','38','较上月 +8 位')}${stat('本月实收','¥1,392','已核验支付的订阅订单')}${stat('付费转化率','29.7%','38 位付费 / 128 位注册')}${stat('未来 7 天到期','6','当前有效订阅','highlight')}</div><section class="operations-banner" data-review-id="portal-commercial-summary"><div><p class="eyebrow">2026 年 11 月</p><h2>让更多创作者，持续把想法做出来。</h2><p>新增付费会员 12 位，完成续费 9 笔。<br>统计只使用订阅与订单数据。</p></div><strong>+26.7%<small style="display:block;font-size:11px;font-weight:400;margin-top:8px">付费会员环比增长</small></strong></section><section class="panel"><div class="panel-heading"><div><h2>会员套餐分布</h2><p>当前有效权益，不含待付款订单。</p></div>${link('查看订阅 '+icon('arrow'),'admin-subscriptions','default','button quiet')}</div>${table(['套餐','账号数量','占比','月付 / 年付'],[['免费版','90','70.3%','—'],['专业版','30','23.4%','22 / 8'],['创作版','8','6.3%','5 / 3']])}</section><section class="panel"><div class="panel-heading"><h2>最近订阅订单</h2>${link('全部订单 '+icon('arrow'),'admin-orders','default','button quiet')}</div>${orderTable()}</section>${privacy()}`;return out;}
export function accountAdmin(model){const s=model.scene;let out=heading('MEMBERS / ACCOUNTS','会员账号','通过业务账号定位订阅服务。')+search('搜索业务账号 ID');if(s==='empty')return out+`<section class="panel">${empty('没有匹配的会员账号','请检查业务账号 ID。')}</section>`;
 out+=`<section class="panel">${table(['业务账号','联系邮箱','会员套餐','订阅状态','有效至','操作'],accounts.filter(a=>!model.search||a[0].includes(model.search)).map(a=>[a[0],a[1],a[2],pill(a[3],a[3]==='生效中'?'success':''),a[4],button('订阅详情','account-detail:'+a[0],'quiet')]))}${pager('128')}</section>${privacy()}`;
 if(s==='detail')out+=dialog('会员账号','acct_1042 · l***@example.test',facts([['会员套餐','专业版 · 月付'],['订阅状态',pill('生效中','success')],['有效至','2026-12-15'],['续费方式','自动续费']])+`<hr><div class="heading-actions">${link('查看订阅','admin-subscriptions','detail','button secondary')}${link('查看订单','admin-orders','detail','button secondary')}</div>`,button('关闭','close-dialog','primary'),{form:'noop'});return out;}
export function planAdmin(model){const s=model.scene;let out=heading('PLANS / ENTITLEMENTS','套餐与权益','维护清楚的定价与项目权益，为每笔订阅保留成交承诺。',button('修改专业版','edit-plan','primary'));
 if(s==='saved')out+=alert('套餐版本 4 已发布','仅新订单使用新权益；现有已付订阅与历史订单保留成交快照。','success');
 if(s==='conflict')out+=alert('套餐已被其他运维人员更新','你的修改尚未发布。请刷新最新版本后重新确认。','danger');
 out+=`<section class="panel">${table(['套餐','项目名额','托管空间','月付 / 年付','版本','状态'],plans.map(p=>[p.name,`${s==='saved'&&p.id==='pro'?model.planDraft?.['plan-projects']??p.projects:p.projects} 个`,s==='saved'&&p.id==='pro'?`${model.planDraft?.['plan-storage']??2048} MiB`:p.storage,`¥${s==='saved'&&p.id==='pro'?model.planDraft?.['plan-monthly']??p.price:p.price} / ¥${s==='saved'&&p.id==='pro'?model.planDraft?.['plan-annual']??p.annual:p.annual}`,s==='saved'&&p.id==='pro'?'v4':'v3',pill('已发布','success')]))}</section><section class="panel padded"><h2 style="font-size:17px;margin-bottom:12px">每一笔成交，都有自己的权益快照。</h2><p class="key-note">新版本只应用到新订单。修改套餐不会减少已付用户当前权益，不会删除已有项目。</p><p class="key-note" style="margin-top:12px">到期回免费套餐时，已有内容与评审继续保留，超额仅限制新增分配。</p></section>`;
 if(s==='edit'||s==='publish')out+=dialog(s==='edit'?'修改专业版套餐':'发布专业版新版本？',s==='edit'?'基于版本 3 编辑，发布前需再次确认影响。':'本次配置仅应用新订单，不修改已付权益。',s==='edit'?`<div class="two-fields">${field('plan-projects','项目名额',{type:'number',value:'20'})}${field('plan-storage','托管空间（MiB）',{type:'number',value:'2048'})}${field('plan-monthly','月付价格（CNY）',{type:'number',value:'29'})}${field('plan-annual','年付价格（CNY）',{type:'number',value:'290'})}</div>${reason()}`:facts([['新版本','专业版 · v4'],['项目 / 容量',`${model.planDraft?.['plan-projects']??20} 个 / ${model.planDraft?.['plan-storage']??2048} MiB`],['月付 / 年付',`¥${model.planDraft?.['plan-monthly']??29} / ¥${model.planDraft?.['plan-annual']??290}`],['影响范围','发布后新订单'],['已有订阅','保留原成交权益']])+check('plan-confirm','我确认不改写既有成交快照。'),submit(s==='edit'?'预览发布':'确认发布',s==='publish'?'data-danger-submit disabled':''),{form:s==='edit'?'edit-plan':'publish-plan'});return out;}
export function subscriptions(model){const s=model.scene;let out=heading('MEMBERSHIPS / SUBSCRIPTIONS','订阅管理','查看会员有效期与续费状态。')+search('搜索业务账号或订阅 ID');if(s==='empty')return out+`<section class="panel">${empty('没有匹配的订阅','调整业务账号或订阅条件后重试。')}</section>`;
 out+=`<section class="panel">${table(['订阅 / 业务账号','套餐 / 周期','有效期','续费状态','操作'],[['sub_1042<small>acct_1042 · l***@example.test</small>','专业版 · 月付',s==='expired'?'2026-10-15 至 2026-11-15':'2026-11-15 至 2026-12-15',pill(s==='expired'?'已到期':'自动续费',s==='expired'?'':'success'),button('查看详情','subscription-detail')],['sub_1044<small>acct_1044 · y***@example.test</small>','专业版 · 年付','2025-12-01 至 2026-12-01',pill('到期不续费','sand'),button('查看详情','subscription-detail')]])}${pager('38')}</section>${privacy()}`;
 if(s==='detail')out+=dialog('商业订阅详情','sub_1042 · acct_1042',facts([['联系邮箱','l***@example.test'],['成交套餐','专业版 · 月付 · v3'],['权益','20 个项目 / 2 GiB'],['有效期','2026-11-15 至 2026-12-15'],['来源订单','ord_20261115_1042'],['续费方式','按周期自动续费']]),link('查看来源订单','admin-orders','detail','button primary'),{form:'noop'});return out;}
function orderTable(state='default',refundScene){
 const status=refundStatuses[state]??(state==='pending'?['支付确认中','sand']:state==='failed'?['支付失败','danger']:['已支付','success']);
 const refundStatus=refundStatuses[refundScene];
 return table(['业务订单','业务账号','套餐 / 周期','金额','状态','操作'],[['ord_20261115_1042','acct_1042<small>l***@example.test</small>','专业版 · 月付','¥29.00 CNY',pill(...(state==='default'&&refundStatus?refundStatus:status)),state==='default'&&refundScene?link(refundScene==='refund-requested'?'审核退款':'查看退款','admin-orders',refundScene,'button quiet'):button('查看详情','admin-order-detail','quiet')],['ord_20261114_1038','acct_1038<small>c***@example.test</small>','专业版 · 年付','¥290.00 CNY',pill('已支付','success'),'—']]);
}
export function commercialOrders(model){
 const s=model.scene;
 const refund=refundStatuses[s==='refund-reject'?'refund-requested':s];
 let out=heading('COMMERCE / ORDERS','订单记录','查看订单与支付状态，审核和处理用户提交的退款。')+search('搜索业务订单或业务账号 ID',null);
 if(s==='empty')return out+`<section class="panel">${empty('没有匹配的订单','请调整订单号或业务账号 ID。')}</section>`;
 out+=`<section class="panel">${orderTable(s==='refund-reject'?'refund-requested':s,model.adminRefundState??'refund-requested')}${pager('86')}</section>${privacy()}`;
 if(['detail','pending','failed'].includes(s)){
  const paid=s==='detail';
  const detail=facts([['业务账号','acct_1042 · l***@example.test'],['成交快照','专业版 · 月付 · v3'],['应付 / 实付',paid?'¥29.00 / ¥29.00 CNY':'¥29.00 / 尚未确认'],['订单时间','2026-11-15 10:32'],['支付状态',pill(paid?'已核验付款':s==='pending'?'支付确认中':'支付失败',paid?'success':'sand')],['权益状态',paid?'已生效 · 至 2026-12-15':'未生效']]);
  const note=paid?'用户提交退款申请后，可在订单记录中开始审核。':s==='failed'?'未产生实付金额，无需发起退款。':'核验付款成功后才会发放权益。';
  out+=dialog('业务订单详情','ord_20261115_1042',detail+alert(paid?'退款申请':'付款核验',note),button('关闭','close-dialog','primary'),{form:'noop'});
 }
 if(refund){
  const details=facts([['订单 / 账号','ord_20261115_1042 · acct_1042'],['实付 / 退款金额','¥29.00 / ¥29.00 CNY'],['申请原因',esc(model.refundReason||'订阅后未使用，申请退款。')],['处理状态',pill(...refund)]]);
  if(s==='refund-reject')return out+dialog('拒绝退款申请？','拒绝原因将显示在用户的订单详情。',details+`<div class="field"><label for="refund-rejection">拒绝原因</label><textarea id="refund-rejection" name="refund-rejection" maxlength="500" required></textarea></div>`,submit('确认拒绝退款'),{form:'reject-refund',danger:true,closeScene:'refund-requested'});
  const controls=s==='refund-requested'?`${link('拒绝申请','admin-orders','refund-reject','button secondary')}${submit('同意并发起退款','data-danger-submit disabled')}`:s==='refunding'?button('刷新退款结果','refresh-refund','primary'):s==='refund-failed'?button('重试发起退款','retry-refund','primary'):button('关闭','close-dialog','primary');
  const hint={
   'refund-requested':'全额原路退款。支付服务确认成功后，才结束这笔订单对应的权益和自动续费。',
   'refunding':'等待支付服务确认。请勿重复发起退款。',
   'refunded':'支付服务已确认退款，订阅权益和自动续费已结束。',
   'refund-rejected':esc(model.refundRejection||'此订单暂不符合退款条件。'),
   'refund-failed':'支付服务未完成退款。核对支付记录后可重试，订阅权益保持不变。'
  };
  out+=dialog('退款详情','ord_20261115_1042',details+alert('处理说明',hint[s])+(s==='refund-requested'?check('refund-confirm','我已核对订单和退款金额。'):''),controls,{form:s==='refund-requested'?'approve-refund':'noop'});
 }
 return out;
}
export function audits(model){
 const s=model.scene;
 const filtered=s==='filtered';
 const rows=(filtered?audit.filter(row=>row[2]==='发布套餐'):audit).filter(row=>[row[1],row[2],row[3]].some(value=>value.toLowerCase().includes(model.search.toLowerCase())));
 let out=heading('OPERATIONS / AUDIT','运营审计','查看套餐发布、订单核查和退款处理的操作人、原因与结果。')+search('搜索运维身份、动作或商业对象',null);
 out+=`<div class="list-toolbar">${button('仅显示套餐发布记录','audit-filter',filtered?'primary':'secondary',`aria-pressed="${filtered}"`)}${filtered?pill('已筛选 · 套餐发布'):pill('运营记录只读')}</div>`;
 if(s==='empty'||!rows.length)out+=`<section class="panel">${empty('没有匹配的运营记录','请调整查询条件。')}</section>`;
 else out+=`<section class="panel">${table(['时间','运维身份','动作 / 商业对象','原因','结果'],rows.map(r=>[r[0],r[1],`${r[2]}<small>${r[3]}</small>`,r[4],pill(r[5],'success')]))}</section>`;
 return out+privacy();
}
