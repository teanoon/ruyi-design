# Spec Delta

## MODIFIED Requirements

### Requirement: Membership subscriptions and entitlements
系统 SHALL 提供免费与付费套餐、月年订阅、有效期及项目和容量权益。用户 SHALL 在确认前看到本次价格、购买周期、生效方式及续费方式。支持自动续费的部署 SHALL 经用户明确确认后按授权周期自动续费，显示下一期扣款金额并支持关闭及重新开启。关闭续费 SHALL 阻止尚未发起的下一期自动扣款，并保留已核验的已付权益。采用手动续费的部署 SHALL 在每个新账期由用户主动下单和付款，明确告知到期规则并禁用自动扣款入口和任务。系统 MUST 不保存完整支付卡数据。价格、币种、额度和支付方 SHALL 可配置。

#### Scenario: Membership expires above free quota
- **WHEN** 订阅到期回免费套餐且现有项目超过额度
- **THEN** 用户可查看、评审、同步和清理现有项目，新增分配受限且既有数据保留

#### Scenario: Confirm and restore automatic renewal
- **WHEN** 支持自动续费的部署中，用户首次订阅或重新开启续费并确认扣款条件
- **THEN** 续费按已同意金额和周期授权，条件变化须重新获同意，实际权益仅按已核验订单生效

#### Scenario: Close renewal around the charge boundary
- **WHEN** 用户关闭续费与下一期扣款并发
- **THEN** 尚未发起的扣款被阻止，已提交支付方的订单按核验结果结算；同一账期至多一笔有效扣款，原已付权益不受影响

#### Scenario: Automatic renewal fails
- **WHEN** 自动续费扣款未获成功确认
- **THEN** 会员可查看失败及更新付款方式的入口，当前已付期内权益保留；到期仍无已付后续账期则按免费权益处理

#### Scenario: Renew a membership manually
- **WHEN** 手动续费部署中的付费会员到期，并主动提交新购买订单
- **THEN** 服务用新订单核验付款并发放新账期，会员页面解释手动续费方式，既有订单保持独立可查
