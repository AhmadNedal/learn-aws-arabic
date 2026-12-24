/**
 * Edge and entry-point collectors: Elastic Load Balancing v2, CloudFront, API Gateway (REST and HTTP), Route 53, ACM.
 */
import { ACMClient, DescribeCertificateCommand, ListCertificatesCommand } from '@aws-sdk/client-acm'
import { APIGatewayClient, GetRestApisCommand, GetStagesCommand } from '@aws-sdk/client-api-gateway'
import { ApiGatewayV2Client, GetApisCommand, GetStagesCommand as GetV2StagesCommand } from '@aws-sdk/client-apigatewayv2'
import { CloudFrontClient, ListDistributionsCommand } from '@aws-sdk/client-cloudfront'
import {
  DescribeListenersCommand,
  DescribeLoadBalancerAttributesCommand,
  DescribeLoadBalancersCommand,
  DescribeTargetGroupsCommand,
  DescribeTargetHealthCommand,
  ElasticLoadBalancingV2Client,
} from '@aws-sdk/client-elastic-load-balancing-v2'
import { ListHealthChecksCommand, ListHostedZonesCommand, Route53Client } from '@aws-sdk/client-route-53'
import { resourceUid } from '../../../src/cloud/model.ts'
import { type Collector, capped, collectPages, emptyOutput, forEachLimited, iso, makeResource, rel, tagsFromMap, uidFromArn } from './common.ts'

export const elbCollector: Collector = {
  id: 'elbv2',
  service: 'elb',
  scope: 'regional',
  profile: 'basic',
  actions: [
    'elasticloadbalancing:DescribeLoadBalancers',
    'elasticloadbalancing:DescribeLoadBalancerAttributes',
    'elasticloadbalancing:DescribeListeners',
    'elasticloadbalancing:DescribeTargetGroups',
    'elasticloadbalancing:DescribeTargetHealth',
  ],
  resourceTypes: ['elb.load_balancer', 'elb.target_group'],
  async run(ctx) {
    const out = emptyOutput()
    const elb = ctx.client(ElasticLoadBalancingV2Client)
    const lbs = await collectPages(async (Marker) => {
      const r = await elb.send(new DescribeLoadBalancersCommand({ Marker }))
      return { items: r.LoadBalancers, next: r.NextMarker }
    })
    await forEachLimited(
      capped(lbs.items, 100, out, 'elb:load_balancers'),
      3,
      async (lb) => {
        const arn = lb.LoadBalancerArn!
        const me = resourceUid(ctx.accountId, ctx.region, 'elb.load_balancer', arn)
        const [attrs, listeners] = await Promise.all([elb.send(new DescribeLoadBalancerAttributesCommand({ LoadBalancerArn: arn })), elb.send(new DescribeListenersCommand({ LoadBalancerArn: arn }))])
        const attr = Object.fromEntries((attrs.Attributes ?? []).map((a) => [a.Key ?? '', a.Value ?? '']))
        const subnets = (lb.AvailabilityZones ?? []).map((z) => z.SubnetId ?? '').filter(Boolean)
        out.resources.push(
          makeResource(ctx, {
            type: 'elb.load_balancer',
            nativeId: arn,
            arn,
            name: lb.LoadBalancerName ?? null,
            sourceApi: 'elasticloadbalancing:DescribeLoadBalancers',
            config: {
              lbType: lb.Type ?? null,
              scheme: lb.Scheme ?? null,
              state: lb.State?.Code ?? null,
              dnsName: lb.DNSName ?? null,
              vpcId: lb.VpcId ?? null,
              availabilityZones: (lb.AvailabilityZones ?? []).map((z) => z.ZoneName ?? '').filter(Boolean),
              subnetIds: subnets,
              securityGroupIds: lb.SecurityGroups ?? [],
              deletionProtection: attr['deletion_protection.enabled'] === 'true',
              accessLogs: attr['access_logs.s3.enabled'] === 'true',
              dropInvalidHeaders: attr['routing.http.drop_invalid_header_fields.enabled'] === 'true',
              crossZone: attr['load_balancing.cross_zone.enabled'] ?? null,
              listeners: (listeners.Listeners ?? []).slice(0, 50).map((l) => ({
                port: l.Port ?? null,
                protocol: l.Protocol ?? null,
                sslPolicy: l.SslPolicy ?? null,
                redirectsToHttps: (l.DefaultActions ?? []).some((a) => a.Type === 'redirect' && a.RedirectConfig?.Protocol === 'HTTPS'),
                certificateArns: (l.Certificates ?? []).map((c) => c.CertificateArn ?? '').filter(Boolean),
              })),
              createdAt: iso(lb.CreatedTime),
            },
          }),
        )
        for (const s of subnets) out.relationships.push(rel(resourceUid(ctx.accountId, ctx.region, 'ec2.subnet', s), me, 'contains', 'LoadBalancer.AvailabilityZones.SubnetId'))
        for (const g of lb.SecurityGroups ?? []) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.security_group', g), 'protected_by', 'LoadBalancer.SecurityGroups'))
        for (const l of listeners.Listeners ?? []) {
          for (const a of l.DefaultActions ?? []) {
            const tgs = [a.TargetGroupArn, ...(a.ForwardConfig?.TargetGroups ?? []).map((t) => t.TargetGroupArn)].filter(Boolean) as string[]
            for (const tg of tgs) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'elb.target_group', tg), 'routes_to', 'Listener.DefaultActions.TargetGroupArn'))
          }
          for (const c of l.Certificates ?? []) if (c.CertificateArn) out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'acm.certificate', c.CertificateArn), 'uses_key', 'Listener.Certificates'))
        }
      },
      out,
      'elb:DescribeLoadBalancer',
    )
    const tgs = await collectPages(async (Marker) => {
      const r = await elb.send(new DescribeTargetGroupsCommand({ Marker }))
      return { items: r.TargetGroups, next: r.NextMarker }
    })
    await forEachLimited(
      capped(tgs.items, 150, out, 'elb:target_groups'),
      4,
      async (tg) => {
        const arn = tg.TargetGroupArn!
        const me = resourceUid(ctx.accountId, ctx.region, 'elb.target_group', arn)
        const health = await elb.send(new DescribeTargetHealthCommand({ TargetGroupArn: arn }))
        const targets = (health.TargetHealthDescriptions ?? []).slice(0, 200)
        out.resources.push(
          makeResource(ctx, {
            type: 'elb.target_group',
            nativeId: arn,
            arn,
            name: tg.TargetGroupName ?? null,
            sourceApi: 'elasticloadbalancing:DescribeTargetGroups',
            config: {
              targetType: tg.TargetType ?? null,
              protocol: tg.Protocol ?? null,
              port: tg.Port ?? null,
              vpcId: tg.VpcId ?? null,
              healthCheckPath: tg.HealthCheckPath ?? null,
              healthCheckEnabled: tg.HealthCheckEnabled ?? null,
              loadBalancerArns: tg.LoadBalancerArns ?? [],
              targetCount: targets.length,
              healthyCount: targets.filter((t) => t.TargetHealth?.State === 'healthy').length,
              unhealthyCount: targets.filter((t) => t.TargetHealth?.State === 'unhealthy').length,
            },
          }),
        )
        for (const t of targets) {
          const id = t.Target?.Id
          if (!id) continue
          if (tg.TargetType === 'instance') out.relationships.push(rel(me, resourceUid(ctx.accountId, ctx.region, 'ec2.instance', id), 'targets', 'TargetHealth.Target.Id'))
          else if (tg.TargetType === 'lambda') {
            const fn = uidFromArn(id)
            if (fn) out.relationships.push(rel(me, fn, 'targets', 'TargetHealth.Target.Id'))
          }
        }
      },
      out,
      'elb:DescribeTargetHealth',
    )
    out.partial = out.partial || lbs.truncated || tgs.truncated
    return out
  },
}

export const cloudfrontCollector: Collector = {
  id: 'cloudfront',
  service: 'cloudfront',
  scope: 'global',
  profile: 'basic',
  actions: ['cloudfront:ListDistributions'],
  resourceTypes: ['cloudfront.distribution'],
  async run(ctx) {
    const out = emptyOutput()
    const cf = ctx.client(CloudFrontClient, 'us-east-1')
    const dists = await collectPages(async (Marker) => {
      const r = await cf.send(new ListDistributionsCommand({ Marker }))
      return { items: r.DistributionList?.Items, next: r.DistributionList?.IsTruncated ? r.DistributionList.NextMarker : undefined }
    })
    for (const d of dists.items) {
      const me = resourceUid(ctx.accountId, 'global', 'cloudfront.distribution', d.Id!)
      const origins = (d.Origins?.Items ?? []).map((o) => ({
        id: o.Id ?? null,
        domain: o.DomainName ?? null,
        s3: Boolean(o.S3OriginConfig),
        oac: Boolean(o.OriginAccessControlId),
        protocolPolicy: o.CustomOriginConfig?.OriginProtocolPolicy ?? null,
      }))
      out.resources.push(
        makeResource(ctx, {
          region: 'global',
          type: 'cloudfront.distribution',
          nativeId: d.Id!,
          arn: d.ARN ?? null,
          name: d.DomainName ?? null,
          sourceApi: 'cloudfront:ListDistributions',
          config: {
            enabled: Boolean(d.Enabled),
            domainName: d.DomainName ?? null,
            aliases: d.Aliases?.Items ?? [],
            priceClass: d.PriceClass ?? null,
            viewerProtocolPolicy: d.DefaultCacheBehavior?.ViewerProtocolPolicy ?? null,
            minimumProtocolVersion: d.ViewerCertificate?.MinimumProtocolVersion ?? null,
            webAclId: d.WebACLId || null,
            httpVersion: d.HttpVersion ?? null,
            origins,
            compress: Boolean(d.DefaultCacheBehavior?.Compress),
          },
        }),
      )
      // Origins are matched by domain name, so the relationship is inferred rather than confirmed.
      for (const o of origins) {
        const m = /^([^.]+(?:\.[^.]+)*?)\.s3[.-]/.exec(o.domain ?? '')
        if (o.s3 && m) out.relationships.push(rel(me, resourceUid(ctx.accountId, 'global', 's3.bucket', m[1]), 'routes_to', 'Distribution.Origins.DomainName', 'inferred'))
      }
    }
    out.partial = dists.truncated
    return out
  },
}

export const apiGatewayCollector: Collector = {
  id: 'apigateway',
  service: 'apigateway',
  scope: 'regional',
  profile: 'basic',
  actions: ['apigateway:GET'],
  resourceTypes: ['apigateway.rest_api', 'apigateway.http_api'],
  async run(ctx) {
    const out = emptyOutput()
    const rest = ctx.client(APIGatewayClient)
    const v2 = ctx.client(ApiGatewayV2Client)
    const apis = await collectPages(async (position) => {
      const r = await rest.send(new GetRestApisCommand({ position, limit: 500 }))
      return { items: r.items, next: r.position }
    }, 5)
    await forEachLimited(
      capped(apis.items, 100, out, 'apigateway:rest_apis'),
      3,
      async (a) => {
        const stages = await rest.send(new GetStagesCommand({ restApiId: a.id }))
        out.resources.push(
          makeResource(ctx, {
            type: 'apigateway.rest_api',
            nativeId: a.id!,
            name: a.name ?? null,
            tags: tagsFromMap(a.tags),
            sourceApi: 'apigateway:GetRestApis',
            config: {
              endpointTypes: a.endpointConfiguration?.types ?? [],
              hasResourcePolicy: Boolean(a.policy),
              createdAt: iso(a.createdDate),
              stages: (stages.item ?? []).slice(0, 20).map((s) => ({
                name: s.stageName ?? null,
                tracing: Boolean(s.tracingEnabled),
                webAcl: Boolean(s.webAclArn),
                cacheEnabled: Boolean(s.cacheClusterEnabled),
                accessLogs: Boolean(s.accessLogSettings?.destinationArn),
                throttlingConfigured: Object.values(s.methodSettings ?? {}).some((m) => m.throttlingRateLimit !== undefined),
              })),
            },
          }),
        )
      },
      out,
      'apigateway:GetStages',
    )
    const httpApis = await collectPages(async (NextToken) => {
      const r = await v2.send(new GetApisCommand({ NextToken }))
      return { items: r.Items, next: r.NextToken }
    }, 5)
    await forEachLimited(
      capped(httpApis.items, 100, out, 'apigateway:http_apis'),
      3,
      async (a) => {
        const stages = await v2.send(new GetV2StagesCommand({ ApiId: a.ApiId }))
        out.resources.push(
          makeResource(ctx, {
            type: 'apigateway.http_api',
            nativeId: a.ApiId!,
            name: a.Name ?? null,
            tags: tagsFromMap(a.Tags),
            sourceApi: 'apigateway:GetApis',
            config: {
              protocolType: a.ProtocolType ?? null,
              endpoint: a.ApiEndpoint ?? null,
              disableExecuteApiEndpoint: Boolean(a.DisableExecuteApiEndpoint),
              stages: (stages.Items ?? []).slice(0, 20).map((s) => ({
                name: s.StageName ?? null,
                accessLogs: Boolean(s.AccessLogSettings?.DestinationArn),
                autoDeploy: Boolean(s.AutoDeploy),
                throttlingConfigured: s.DefaultRouteSettings?.ThrottlingRateLimit !== undefined,
              })),
            },
          }),
        )
      },
      out,
      'apigatewayv2:GetStages',
    )
    out.partial = out.partial || apis.truncated || httpApis.truncated
    return out
  },
}

export const route53Collector: Collector = {
  id: 'route53',
  service: 'route53',
  scope: 'global',
  profile: 'basic',
  actions: ['route53:ListHostedZones', 'route53:ListHealthChecks'],
  resourceTypes: ['route53.hosted_zone', 'route53.health_check'],
  async run(ctx) {
    const out = emptyOutput()
    const r53 = ctx.client(Route53Client, 'us-east-1')
    const zones = await collectPages(async (Marker) => {
      const r = await r53.send(new ListHostedZonesCommand({ Marker }))
      return { items: r.HostedZones, next: r.IsTruncated ? r.NextMarker : undefined }
    })
    for (const z of zones.items) {
      const id = z.Id!.replace('/hostedzone/', '')
      out.resources.push(
        makeResource(ctx, {
          region: 'global',
          type: 'route53.hosted_zone',
          nativeId: id,
          name: z.Name ?? null,
          sourceApi: 'route53:ListHostedZones',
          config: { privateZone: Boolean(z.Config?.PrivateZone), recordCount: z.ResourceRecordSetCount ?? null },
        }),
      )
    }
    const checks = await collectPages(async (Marker) => {
      const r = await r53.send(new ListHealthChecksCommand({ Marker }))
      return { items: r.HealthChecks, next: r.IsTruncated ? r.NextMarker : undefined }
    })
    for (const h of checks.items) {
      out.resources.push(
        makeResource(ctx, {
          region: 'global',
          type: 'route53.health_check',
          nativeId: h.Id!,
          name: h.HealthCheckConfig?.FullyQualifiedDomainName ?? h.Id ?? null,
          sourceApi: 'route53:ListHealthChecks',
          config: {
            checkType: h.HealthCheckConfig?.Type ?? null,
            fqdn: h.HealthCheckConfig?.FullyQualifiedDomainName ?? null,
            failureThreshold: h.HealthCheckConfig?.FailureThreshold ?? null,
            regions: h.HealthCheckConfig?.Regions ?? [],
          },
        }),
      )
    }
    out.partial = zones.truncated || checks.truncated
    return out
  },
}

export const acmCollector: Collector = {
  id: 'acm',
  service: 'acm',
  scope: 'regional',
  profile: 'basic',
  actions: ['acm:ListCertificates', 'acm:DescribeCertificate'],
  resourceTypes: ['acm.certificate'],
  async run(ctx) {
    const out = emptyOutput()
    const acm = ctx.client(ACMClient)
    const certs = await collectPages(async (NextToken) => {
      const r = await acm.send(new ListCertificatesCommand({ NextToken }))
      return { items: r.CertificateSummaryList, next: r.NextToken }
    })
    await forEachLimited(
      capped(certs.items, 100, out, 'acm:certificates'),
      4,
      async (c) => {
        const d = (await acm.send(new DescribeCertificateCommand({ CertificateArn: c.CertificateArn }))).Certificate
        if (!d) return
        out.resources.push(
          makeResource(ctx, {
            type: 'acm.certificate',
            nativeId: d.CertificateArn!,
            arn: d.CertificateArn ?? null,
            name: d.DomainName ?? null,
            sourceApi: 'acm:DescribeCertificate',
            config: {
              status: d.Status ?? null,
              certType: d.Type ?? null,
              notAfter: iso(d.NotAfter),
              renewalEligibility: d.RenewalEligibility ?? null,
              inUse: (d.InUseBy ?? []).length > 0,
              keyAlgorithm: d.KeyAlgorithm ?? null,
            },
          }),
        )
      },
      out,
      'acm:DescribeCertificate',
    )
    out.partial = out.partial || certs.truncated
    return out
  },
}
