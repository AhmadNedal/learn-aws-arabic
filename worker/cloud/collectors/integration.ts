/**
 * Application integration collectors: SQS, SNS, EventBridge, Step Functions.
 * Message bodies are never read; only queue/topic attributes and wiring are collected.
 */
import { EventBridgeClient, ListEventBusesCommand, ListRulesCommand, ListTargetsByRuleCommand } from '@aws-sdk/client-eventbridge'
import { DescribeStateMachineCommand, ListStateMachinesCommand, SFNClient } from '@aws-sdk/client-sfn'
import { GetTopicAttributesCommand, ListSubscriptionsCommand, ListTopicsCommand, SNSClient } from '@aws-sdk/client-sns'
import { GetQueueAttributesCommand, ListQueuesCommand, SQSClient } from '@aws-sdk/client-sqs'
import { resourceUid } from '../../../src/cloud/model.ts'
import { type Collector, capped, collectPages, emptyOutput, forEachLimited, iso, makeResource, parsePolicy, policyJson, rel, summarizePolicy, uidFromArn } from './common.ts'

export const sqsCollector: Collector = {
  id: 'sqs',
  service: 'sqs',
  scope: 'regional',
  profile: 'basic',
  actions: ['sqs:ListQueues', 'sqs:GetQueueAttributes'],
  resourceTypes: ['sqs.queue'],
  async run(ctx) {
    const out = emptyOutput()
    const sqs = ctx.client(SQSClient)
    const urls = await collectPages(async (NextToken) => {
      const r = await sqs.send(new ListQueuesCommand({ NextToken, MaxResults: 1000 }))
      return { items: r.QueueUrls, next: r.NextToken }
    }, 5)
    await forEachLimited(
      capped(urls.items, 300, out, 'sqs:queues'),
      5,
      async (QueueUrl) => {
        const a = (await sqs.send(new GetQueueAttributesCommand({ QueueUrl, AttributeNames: ['All'] }))).Attributes ?? {}
        const name = QueueUrl.split('/').pop()!
        const me = resourceUid(ctx.accountId, ctx.region, 'sqs.queue', name)
        let redrive: { deadLetterTargetArn?: string; maxReceiveCount?: number } | null = null
        try {
          redrive = a.RedrivePolicy ? JSON.parse(a.RedrivePolicy) : null
        } catch {
          redrive = null
        }
        out.resources.push(
          makeResource(ctx, {
            type: 'sqs.queue',
            nativeId: name,
            arn: a.QueueArn ?? null,
            name,
            sourceApi: 'sqs:GetQueueAttributes',
            config: {
              fifo: name.endsWith('.fifo'),
              visibilityTimeout: Number(a.VisibilityTimeout ?? 0),
              retentionSeconds: Number(a.MessageRetentionPeriod ?? 0),
              approximateMessages: Number(a.ApproximateNumberOfMessages ?? 0),
              sseKms: Boolean(a.KmsMasterKeyId),
              sseSqs: a.SqsManagedSseEnabled === 'true',
              deadLetterTargetArn: redrive?.deadLetterTargetArn ?? null,
              maxReceiveCount: redrive?.maxReceiveCount ?? null,
              policy: a.Policy ? policyJson(summarizePolicy(parsePolicy(a.Policy))) : null,
            },
          }),
        )
        const dlq = uidFromArn(redrive?.deadLetterTargetArn)
        if (dlq) out.relationships.push(rel(me, dlq, 'publishes_to', 'Queue.RedrivePolicy.deadLetterTargetArn'))
      },
      out,
      'sqs:GetQueueAttributes',
    )
    out.partial = out.partial || urls.truncated
    return out
  },
}

export const snsCollector: Collector = {
  id: 'sns',
  service: 'sns',
  scope: 'regional',
  profile: 'basic',
  actions: ['sns:ListTopics', 'sns:GetTopicAttributes', 'sns:ListSubscriptions'],
  resourceTypes: ['sns.topic'],
  async run(ctx) {
    const out = emptyOutput()
    const sns = ctx.client(SNSClient)
    const topics = await collectPages(async (NextToken) => {
      const r = await sns.send(new ListTopicsCommand({ NextToken }))
      return { items: r.Topics, next: r.NextToken }
    })
    await forEachLimited(
      capped(topics.items, 300, out, 'sns:topics'),
      5,
      async (t) => {
        const a = (await sns.send(new GetTopicAttributesCommand({ TopicArn: t.TopicArn }))).Attributes ?? {}
        out.resources.push(
          makeResource(ctx, {
            type: 'sns.topic',
            nativeId: t.TopicArn!,
            arn: t.TopicArn ?? null,
            name: t.TopicArn!.split(':').pop() ?? null,
            sourceApi: 'sns:GetTopicAttributes',
            config: {
              sseKms: Boolean(a.KmsMasterKeyId),
              subscriptionsConfirmed: Number(a.SubscriptionsConfirmed ?? 0),
              fifo: a.FifoTopic === 'true',
              policy: a.Policy ? policyJson(summarizePolicy(parsePolicy(a.Policy))) : null,
            },
          }),
        )
      },
      out,
      'sns:GetTopicAttributes',
    )
    const subs = await collectPages(async (NextToken) => {
      const r = await sns.send(new ListSubscriptionsCommand({ NextToken }))
      return { items: r.Subscriptions, next: r.NextToken }
    }, 10)
    for (const s of subs.items) {
      if (s.Protocol !== 'sqs' && s.Protocol !== 'lambda') continue
      const target = uidFromArn(s.Endpoint)
      const topic = uidFromArn(s.TopicArn)
      if (target && topic) out.relationships.push(rel(topic, target, 'publishes_to', 'Subscription.Endpoint'))
    }
    out.partial = out.partial || topics.truncated || subs.truncated
    return out
  },
}

export const eventBridgeCollector: Collector = {
  id: 'eventbridge',
  service: 'eventbridge',
  scope: 'regional',
  profile: 'basic',
  actions: ['events:ListEventBuses', 'events:ListRules', 'events:ListTargetsByRule'],
  resourceTypes: ['eventbridge.bus', 'eventbridge.rule'],
  async run(ctx) {
    const out = emptyOutput()
    const eb = ctx.client(EventBridgeClient)
    const buses = await collectPages(async (NextToken) => {
      const r = await eb.send(new ListEventBusesCommand({ NextToken }))
      return { items: r.EventBuses, next: r.NextToken }
    }, 5)
    for (const b of buses.items) {
      out.resources.push(makeResource(ctx, { type: 'eventbridge.bus', nativeId: b.Arn!, arn: b.Arn ?? null, name: b.Name ?? null, sourceApi: 'events:ListEventBuses', config: { hasPolicy: Boolean(b.Policy) } }))
    }
    for (const b of capped(buses.items, 10, out, 'events:buses')) {
      const rules = await collectPages(async (NextToken) => {
        const r = await eb.send(new ListRulesCommand({ EventBusName: b.Name, NextToken }))
        return { items: r.Rules, next: r.NextToken }
      }, 5)
      await forEachLimited(
        capped(rules.items, 100, out, 'events:rules'),
        4,
        async (rule) => {
          const me = resourceUid(ctx.accountId, ctx.region, 'eventbridge.rule', rule.Arn!)
          const targets = (await eb.send(new ListTargetsByRuleCommand({ Rule: rule.Name, EventBusName: b.Name }))).Targets ?? []
          out.resources.push(
            makeResource(ctx, {
              type: 'eventbridge.rule',
              nativeId: rule.Arn!,
              arn: rule.Arn ?? null,
              name: rule.Name ?? null,
              sourceApi: 'events:ListRules',
              config: {
                bus: b.Name ?? null,
                state: rule.State ?? null,
                schedule: rule.ScheduleExpression ?? null,
                hasPattern: Boolean(rule.EventPattern),
                targetCount: targets.length,
                targetsWithDlq: targets.filter((t) => t.DeadLetterConfig?.Arn).length,
              },
            }),
          )
          out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'eventbridge.bus', b.Arn!), me, 'contains', 'Rule.EventBusName'))
          for (const t of targets) {
            const target = uidFromArn(t.Arn)
            if (target) out.relationships.push(rel(me, target, 'triggers', 'Target.Arn'))
          }
        },
        out,
        'events:ListTargetsByRule',
      )
      if (rules.truncated) out.partial = true
    }
    return out
  },
}

export const stepFunctionsCollector: Collector = {
  id: 'stepfunctions',
  service: 'sfn',
  scope: 'regional',
  // DescribeStateMachine returns the definition, which can embed literal secrets: opt-in only, scrubbed on receipt.
  profile: 'workload',
  actions: ['states:ListStateMachines', 'states:DescribeStateMachine'],
  resourceTypes: ['sfn.state_machine'],
  async run(ctx) {
    const out = emptyOutput()
    const sfn = ctx.client(SFNClient)
    const machines = await collectPages(async (nextToken) => {
      const r = await sfn.send(new ListStateMachinesCommand({ nextToken }))
      return { items: r.stateMachines, next: r.nextToken }
    })
    await forEachLimited(
      capped(machines.items, 100, out, 'states:state_machines'),
      4,
      async (m) => {
        const d = await sfn.send(new DescribeStateMachineCommand({ stateMachineArn: m.stateMachineArn }))
        const me = resourceUid(ctx.accountId, ctx.region, 'sfn.state_machine', m.stateMachineArn!)
        // The definition was replaced on receipt by the resource ARNs it references (sensitive.ts).
        const referenced = new Set<string>((d as { DefinitionResourceArns?: string[] }).DefinitionResourceArns ?? [])
        out.resources.push(
          makeResource(ctx, {
            type: 'sfn.state_machine',
            nativeId: m.stateMachineArn!,
            arn: m.stateMachineArn ?? null,
            name: m.name ?? null,
            sourceApi: 'states:DescribeStateMachine',
            config: {
              machineType: d.type ?? null,
              loggingLevel: d.loggingConfiguration?.level ?? 'OFF',
              tracing: Boolean(d.tracingConfiguration?.enabled),
              roleArn: d.roleArn ?? null,
              createdAt: iso(d.creationDate),
              referencedResources: referenced.size,
            },
          }),
        )
        for (const arn of [...referenced].slice(0, 50)) {
          const target = uidFromArn(arn)
          if (target) out.relationships.push(rel(me, target, 'triggers', 'StateMachine.definition', 'inferred'))
        }
      },
      out,
      'states:DescribeStateMachine',
    )
    out.partial = out.partial || machines.truncated
    return out
  },
}
