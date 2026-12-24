/**
 * EC2 networking collector: VPCs, subnets, route tables, internet gateways, NAT gateways, security groups, network ACLs, Elastic IPs, flow logs.
 */
import {
  DescribeAddressesCommand,
  DescribeFlowLogsCommand,
  DescribeInternetGatewaysCommand,
  DescribeNatGatewaysCommand,
  DescribeNetworkAclsCommand,
  DescribeRouteTablesCommand,
  DescribeSecurityGroupsCommand,
  DescribeSubnetsCommand,
  DescribeVpcEndpointsCommand,
  DescribeVpcsCommand,
  EC2Client,
  type IpPermission,
} from '@aws-sdk/client-ec2'
import { resourceUid } from '../../../src/cloud/model.ts'
import { type Collector, emptyOutput, forEachPage, iso, makeResource, nameTag, rel, tagsFromList } from './common.ts'

const WORLD = new Set(['0.0.0.0/0', '::/0'])
/** Keeps at most `max` CIDRs, always keeping internet-wide ranges so truncation can never hide an open rule. */
const keepWorld = (list: string[], max: number) => [...list.filter((c) => WORLD.has(c)), ...list.filter((c) => !WORLD.has(c))].slice(0, max)
const isWorld = (p: IpPermission) => (p.IpRanges ?? []).some((r) => WORLD.has(r.CidrIp ?? '')) || (p.Ipv6Ranges ?? []).some((r) => WORLD.has(r.CidrIpv6 ?? ''))

export function summarizePermissions(perms: IpPermission[] | undefined) {
  const list = perms ?? []
  return [...list.filter(isWorld), ...list.filter((p) => !isWorld(p))].slice(0, 100).map((p) => ({
    protocol: p.IpProtocol ?? '-1',
    fromPort: p.FromPort ?? null,
    toPort: p.ToPort ?? null,
    cidrs: keepWorld((p.IpRanges ?? []).map((r) => r.CidrIp ?? '').filter(Boolean), 50),
    ipv6Cidrs: keepWorld((p.Ipv6Ranges ?? []).map((r) => r.CidrIpv6 ?? '').filter(Boolean), 50),
    groups: (p.UserIdGroupPairs ?? [])
      .map((g) => g.GroupId ?? '')
      .filter(Boolean)
      .slice(0, 50),
    prefixLists: (p.PrefixListIds ?? [])
      .map((g) => g.PrefixListId ?? '')
      .filter(Boolean)
      .slice(0, 20),
  }))
}

export const networkCollector: Collector = {
  id: 'ec2-network',
  service: 'ec2',
  scope: 'regional',
  profile: 'basic',
  actions: [
    'ec2:DescribeVpcs',
    'ec2:DescribeSubnets',
    'ec2:DescribeRouteTables',
    'ec2:DescribeInternetGateways',
    'ec2:DescribeNatGateways',
    'ec2:DescribeSecurityGroups',
    'ec2:DescribeNetworkAcls',
    'ec2:DescribeAddresses',
    'ec2:DescribeFlowLogs',
    'ec2:DescribeVpcEndpoints',
  ],
  resourceTypes: ['ec2.vpc', 'ec2.subnet', 'ec2.route_table', 'ec2.internet_gateway', 'ec2.nat_gateway', 'ec2.security_group', 'ec2.network_acl', 'ec2.elastic_ip', 'ec2.vpc_endpoint'],
  async run(ctx) {
    const out = emptyOutput()
    const ec2 = ctx.client(EC2Client)
    const uid = (type: string, id: string) => resourceUid(ctx.accountId, ctx.region, type, id)

    // Every list is paged explicitly (MaxResults) and normalized page by page, so one page of SDK objects is alive at a
    // time. Without MaxResults several EC2 Describe APIs return the whole list in a single response.
    const flowLogTargets = new Set<string>()
    const flowLogs = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeFlowLogsCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.FlowLogs, next: r.NextToken }
      },
      (page) => {
        for (const f of page) flowLogTargets.add(f.ResourceId ?? '')
      },
    )

    const vpcs = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeVpcsCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.Vpcs, next: r.NextToken }
      },
      (page) => {
        for (const v of page) {
          const tags = tagsFromList(v.Tags)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.vpc',
              nativeId: v.VpcId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeVpcs',
              config: { cidr: v.CidrBlock ?? null, isDefault: Boolean(v.IsDefault), state: v.State ?? null, flowLogsEnabled: flowLogTargets.has(v.VpcId!) },
            }),
          )
        }
      },
    )

    // Route tables are read before subnets: a subnet's route table and public flag come from the associations.
    // A subnet without an explicit association uses the VPC main route table.
    const subnetRouteTable = new Map<string, string>()
    const mainRouteTable = new Map<string, string>()
    const publicRouteTables = new Set<string>()
    const routeTables = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeRouteTablesCommand({ NextToken, MaxResults: 100 }))
        return { items: r.RouteTables, next: r.NextToken }
      },
      (page) => {
        for (const rt of page) {
          for (const a of rt.Associations ?? []) {
            if (a.Main && rt.VpcId) mainRouteTable.set(rt.VpcId, rt.RouteTableId!)
            if (a.SubnetId) subnetRouteTable.set(a.SubnetId, rt.RouteTableId!)
          }
          const routes = (rt.Routes ?? []).slice(0, 100).map((r) => ({
            destination: r.DestinationCidrBlock ?? r.DestinationIpv6CidrBlock ?? r.DestinationPrefixListId ?? null,
            gatewayId: r.GatewayId ?? null,
            natGatewayId: r.NatGatewayId ?? null,
            transitGatewayId: r.TransitGatewayId ?? null,
            vpcPeeringConnectionId: r.VpcPeeringConnectionId ?? null,
            state: r.State ?? null,
          }))
          if (routes.some((r) => r.gatewayId?.startsWith('igw-') && (r.destination === '0.0.0.0/0' || r.destination === '::/0'))) publicRouteTables.add(rt.RouteTableId!)
          const tags = tagsFromList(rt.Tags)
          const me = uid('ec2.route_table', rt.RouteTableId!)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.route_table',
              nativeId: rt.RouteTableId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeRouteTables',
              config: { vpcId: rt.VpcId ?? null, routes, isPublic: publicRouteTables.has(rt.RouteTableId!) },
            }),
          )
          if (rt.VpcId) out.relationships.push(rel(uid('ec2.vpc', rt.VpcId), me, 'contains', 'RouteTable.VpcId'))
          for (const r of routes) {
            if (r.gatewayId?.startsWith('igw-')) out.relationships.push(rel(me, uid('ec2.internet_gateway', r.gatewayId), 'routes_to', 'RouteTable.Routes.GatewayId'))
            if (r.natGatewayId) out.relationships.push(rel(me, uid('ec2.nat_gateway', r.natGatewayId), 'routes_to', 'RouteTable.Routes.NatGatewayId'))
          }
        }
      },
    )

    const subnets = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeSubnetsCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.Subnets, next: r.NextToken }
      },
      (page) => {
        for (const s of page) {
          const tags = tagsFromList(s.Tags)
          const rtId = subnetRouteTable.get(s.SubnetId!) ?? (s.VpcId ? mainRouteTable.get(s.VpcId) : undefined) ?? null
          const me = uid('ec2.subnet', s.SubnetId!)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.subnet',
              nativeId: s.SubnetId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeSubnets',
              config: {
                vpcId: s.VpcId ?? null,
                cidr: s.CidrBlock ?? null,
                availabilityZone: s.AvailabilityZone ?? null,
                mapPublicIpOnLaunch: Boolean(s.MapPublicIpOnLaunch),
                availableIps: s.AvailableIpAddressCount ?? null,
                routeTableId: rtId,
                isPublic: rtId ? publicRouteTables.has(rtId) : false,
              },
            }),
          )
          if (s.VpcId) out.relationships.push(rel(uid('ec2.vpc', s.VpcId), me, 'contains', 'Subnet.VpcId'))
          if (rtId) out.relationships.push(rel(me, uid('ec2.route_table', rtId), 'routes_to', subnetRouteTable.has(s.SubnetId!) ? 'RouteTable.Associations.SubnetId' : 'RouteTable.Associations.Main'))
        }
      },
    )

    const igws = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeInternetGatewaysCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.InternetGateways, next: r.NextToken }
      },
      (page) => {
        for (const g of page) {
          const tags = tagsFromList(g.Tags)
          const vpcIds = (g.Attachments ?? []).map((a) => a.VpcId ?? '').filter(Boolean)
          out.resources.push(makeResource(ctx, { type: 'ec2.internet_gateway', nativeId: g.InternetGatewayId!, name: nameTag(tags), tags, sourceApi: 'ec2:DescribeInternetGateways', config: { vpcIds } }))
          for (const v of vpcIds) out.relationships.push(rel(uid('ec2.internet_gateway', g.InternetGatewayId!), uid('ec2.vpc', v), 'attached_to', 'InternetGateway.Attachments.VpcId'))
        }
      },
    )

    const nats = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeNatGatewaysCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.NatGateways, next: r.NextToken }
      },
      (page) => {
        for (const n of page) {
          if (n.State === 'deleted') continue
          const tags = tagsFromList(n.Tags)
          const me = uid('ec2.nat_gateway', n.NatGatewayId!)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.nat_gateway',
              nativeId: n.NatGatewayId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeNatGateways',
              config: { vpcId: n.VpcId ?? null, subnetId: n.SubnetId ?? null, state: n.State ?? null, connectivityType: n.ConnectivityType ?? null, createdAt: iso(n.CreateTime) },
            }),
          )
          if (n.SubnetId) out.relationships.push(rel(uid('ec2.subnet', n.SubnetId), me, 'contains', 'NatGateway.SubnetId'))
        }
      },
    )

    const sgs = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeSecurityGroupsCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.SecurityGroups, next: r.NextToken }
      },
      (page) => {
        for (const g of page) {
          const tags = tagsFromList(g.Tags)
          const me = uid('ec2.security_group', g.GroupId!)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.security_group',
              nativeId: g.GroupId!,
              name: g.GroupName ?? nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeSecurityGroups',
              config: { vpcId: g.VpcId ?? null, groupName: g.GroupName ?? null, isDefault: g.GroupName === 'default', ingress: summarizePermissions(g.IpPermissions), egress: summarizePermissions(g.IpPermissionsEgress) },
            }),
          )
          if (g.VpcId) out.relationships.push(rel(uid('ec2.vpc', g.VpcId), me, 'contains', 'SecurityGroup.VpcId'))
        }
      },
    )

    const nacls = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeNetworkAclsCommand({ NextToken, MaxResults: 100 }))
        return { items: r.NetworkAcls, next: r.NextToken }
      },
      (page) => {
        for (const a of page) {
          const tags = tagsFromList(a.Tags)
          const me = uid('ec2.network_acl', a.NetworkAclId!)
          const entries = (a.Entries ?? []).slice(0, 100).map((e) => ({
            rule: e.RuleNumber ?? null,
            egress: Boolean(e.Egress),
            action: e.RuleAction ?? null,
            protocol: e.Protocol ?? null,
            cidr: e.CidrBlock ?? e.Ipv6CidrBlock ?? null,
            fromPort: e.PortRange?.From ?? null,
            toPort: e.PortRange?.To ?? null,
          }))
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.network_acl',
              nativeId: a.NetworkAclId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeNetworkAcls',
              config: { vpcId: a.VpcId ?? null, isDefault: Boolean(a.IsDefault), entries },
            }),
          )
          for (const assoc of a.Associations ?? []) if (assoc.SubnetId) out.relationships.push(rel(uid('ec2.subnet', assoc.SubnetId), me, 'protected_by', 'NetworkAcl.Associations.SubnetId'))
        }
      },
    )

    const eips = await ec2.send(new DescribeAddressesCommand({}))
    for (const e of eips.Addresses ?? []) {
      const tags = tagsFromList(e.Tags)
      const id = e.AllocationId ?? e.PublicIp!
      const me = uid('ec2.elastic_ip', id)
      out.resources.push(
        makeResource(ctx, {
          type: 'ec2.elastic_ip',
          nativeId: id,
          name: nameTag(tags),
          tags,
          sourceApi: 'ec2:DescribeAddresses',
          config: { publicIp: e.PublicIp ?? null, associated: Boolean(e.AssociationId), instanceId: e.InstanceId ?? null, networkInterfaceId: e.NetworkInterfaceId ?? null, domain: e.Domain ?? null },
        }),
      )
      if (e.InstanceId) out.relationships.push(rel(me, uid('ec2.instance', e.InstanceId), 'attached_to', 'Address.InstanceId'))
    }

    const endpoints = await forEachPage(
      async (NextToken) => {
        const r = await ec2.send(new DescribeVpcEndpointsCommand({ NextToken, MaxResults: 1000 }))
        return { items: r.VpcEndpoints, next: r.NextToken }
      },
      (page) => {
        for (const e of page) {
          const tags = tagsFromList(e.Tags)
          const me = uid('ec2.vpc_endpoint', e.VpcEndpointId!)
          out.resources.push(
            makeResource(ctx, {
              type: 'ec2.vpc_endpoint',
              nativeId: e.VpcEndpointId!,
              name: nameTag(tags),
              tags,
              sourceApi: 'ec2:DescribeVpcEndpoints',
              config: { vpcId: e.VpcId ?? null, serviceName: e.ServiceName ?? null, endpointType: e.VpcEndpointType ?? null, state: e.State ?? null },
            }),
          )
          if (e.VpcId) out.relationships.push(rel(uid('ec2.vpc', e.VpcId), me, 'contains', 'VpcEndpoint.VpcId'))
        }
      },
    )

    out.partial = [vpcs, subnets, routeTables, igws, nats, sgs, nacls, endpoints, flowLogs].some((p) => p.truncated)
    return out
  },
}
