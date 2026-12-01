export const pages = [
 ['site-home','官网首页','public',[['default','首页']]],
 ['site-pricing','会员套餐','public',[['default','按月订阅'],['annual','按年订阅']]],
 ['site-guide','开始使用','public',[['default','安装与首次分享'],['connected','首次分享发布后']]],
 ['account-login','登录','auth',[['default','邮箱密码登录'],['error','登录失败'],['locked','请求过于频繁'],['expired','会话已过期'],['loading','正在登录']]],
 ['account-register','注册','auth',[['default','创建账号'],['error','邮箱已被使用'],['verify-sent','验证邮件已发送']]],
 ['account-verify','邮箱验证','auth',[['default','等待验证'],['verified','验证成功'],['expired','链接已过期'],['sending','重新发送中']]],
 ['account-recovery','找回密码','auth',[['default','发送重置邮件'],['sent','邮件发送提示'],['reset','设置新密码'],['invalid','链接无效'],['success','密码已重置']]],
 ['console-projects','我的项目','console',[['default','项目列表'],['empty','尚无项目'],['loading','加载中'],['error','加载失败'],['quota','项目额度已满'],['upload','从本地首次分享']]],
 ['console-project','项目详情','console',[['default','正在分享'],['ended','分享已结束'],['ended-history','分享结束后的版本历史'],['ended-delete','删除已结束的项目'],['restricted','分享被停用'],['history','版本历史'],['ending','结束分享确认'],['delete','删除项目确认'],['cleaning','正在清理'],['failed','清理待重试']]],
 ['console-membership','我的会员','console',[['default','免费会员'],['active','专业版生效'],['checkout','确认订阅'],['pending','等待支付'],['confirming','支付确认中'],['failed','支付失败'],['paid','支付已确认'],['cancel','取消续费确认'],['cancelled','到期不续费'],['expired','到期超额'],['renew','自动续费确认'],['renewal-failed','自动续费失败']]],
 ['console-orders','我的订单','console',[['default','订单列表'],['empty','暂无订单'],['detail','订单详情'],['pending','待付款详情'],['refund-request','申请退款'],['refund-requested','退款已申请'],['refunding','退款处理中'],['refunded','退款成功'],['refund-rejected','退款申请未通过'],['refund-failed','退款未到账']]],
 ['console-keys','API Key','console',[['default','访问凭证'],['empty','尚无 Key'],['create','创建 Key'],['created','仅此一次完整展示'],['revoke','撤销确认'],['revoked','Key 已撤销'],['error','创建失败']]],
 ['console-account','账号设置','console',[['default','账号资料'],['password','修改密码'],['sessions','登录会话'],['reauth','重新验证身份'],['unverified','邮箱未验证'],['disabled','账号已停用']]],
 ['admin-overview','运营概览','admin',[['default','会员与收入'],['loading','统计加载中'],['error','统计暂不可用'],['forbidden','没有管理权限']]],
 ['admin-accounts','会员账号','admin',[['default','脱敏业务账号'],['detail','订阅与订单'],['empty','没有匹配账号']]],
 ['admin-plans','套餐与权益','admin',[['default','已发布套餐'],['edit','修改套餐'],['publish','发布确认'],['conflict','版本冲突'],['saved','发布成功']]],
 ['admin-subscriptions','订阅管理','admin',[['default','订阅列表'],['detail','商业订阅详情'],['expired','到期订阅'],['empty','没有匹配订阅']]],
 ['admin-orders','订单记录','admin',[['default','业务订单'],['detail','成交快照'],['pending','待确认订单'],['failed','失败订单'],['refund-requested','待处理退款'],['refund-reject','填写拒绝原因'],['refunding','退款处理中'],['refunded','退款成功'],['refund-rejected','退款申请未通过'],['refund-failed','退款失败'],['empty','没有匹配订单']]],
 ['admin-audit','运营审计','admin',[['default','运营操作记录'],['empty','没有匹配记录'],['filtered','已筛选记录']]]
];
export const projects=[
 {id:'field-notes',name:'山野拾光 · 品牌官网',description:'把山间的好时光，带到每一个屏幕。',tag:'官网设计',status:'分享中',version:'v08',comments:12,review:3,size:'23.9 MiB',time:'今天 10:24',color:'forest',initial:'山'},
 {id:'ruyi-console',name:'如意设计 · 产品工作区',description:'让每一条意见，都能走到最终确认。',tag:'产品设计',status:'分享中',version:'v13',comments:8,review:2,size:'16.2 MiB',time:'昨天 17:08',color:'sand',initial:'如'},
 {id:'weekend-journal',name:'周末手记 · 移动端',description:'留一点空白，记录日常的小发现。',tag:'移动应用',status:'已结束',version:'—',comments:0,review:0,size:'0 MiB',time:'11月12日',color:'clay',initial:'记'}
];
// Fictional local fixtures. No customer names, project metadata or credentials in operations data.
export const accounts=[['acct_1042','l***@example.test','专业版','生效中','2026-12-15'],['acct_1043','x***@example.test','免费版','免费','—'],['acct_1044','y***@example.test','专业版','到期不续费','2026-12-01']];
export const keys=[['key_mac','MacBook · 本地设计','ruyi_demo_••••a8f2','今天 10:24','有效'],['key_ci','设计验证 · CI','ruyi_demo_••••c219','昨天 17:08','有效'],['key_old','旧电脑','ruyi_demo_••••901b','11月01日','已撤销']];
export const audit=[['今天 10:32','运营 · 陈予','发布套餐','plan_pro · 版本 3','新订单项目额度调整，保留已付权益','已完成'],['今天 10:18','运营 · 陈予','核查订单','ord_20261115_1042','核对支付确认状态','已完成'],['今天 10:08','运营 · 陈予','处理退款','ord_20261114_1038','核对退款金额后原路退回','已完成'],['昨天 18:04','运营 · 陈予','发布套餐','plan_free · 版本 2','调整新用户免费权益说明','已完成']];

export const refundStatuses={
 'refund-requested':['待审核','sand'],
 'refunding':['退款处理中','sand'],
 'refunded':['已退款','success'],
 'refund-rejected':['退款未通过','warning'],
 'refund-failed':['退款失败','danger']
};
