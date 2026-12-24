# Seeds a local moto AWS emulator (http://localhost:5005) with resources that trigger known findings. Test data only.
import boto3, json
kw = dict(endpoint_url='http://localhost:5005', aws_access_key_id='testing', aws_secret_access_key='testing', region_name='us-east-1')
ec2 = boto3.client('ec2', **kw)
vpc = ec2.create_vpc(CidrBlock='10.0.0.0/16')['Vpc']['VpcId']
ec2.create_tags(Resources=[vpc], Tags=[{'Key': 'Name', 'Value': 'prod-vpc'}])
pub = ec2.create_subnet(VpcId=vpc, CidrBlock='10.0.1.0/24', AvailabilityZone='us-east-1a')['Subnet']['SubnetId']
priv = ec2.create_subnet(VpcId=vpc, CidrBlock='10.0.2.0/24', AvailabilityZone='us-east-1b')['Subnet']['SubnetId']
igw = ec2.create_internet_gateway()['InternetGateway']['InternetGatewayId']
ec2.attach_internet_gateway(InternetGatewayId=igw, VpcId=vpc)
rt = ec2.create_route_table(VpcId=vpc)['RouteTable']['RouteTableId']
ec2.create_route(RouteTableId=rt, DestinationCidrBlock='0.0.0.0/0', GatewayId=igw)
ec2.associate_route_table(RouteTableId=rt, SubnetId=pub)
sg = ec2.create_security_group(GroupName='web', Description='web', VpcId=vpc)['GroupId']
ec2.authorize_security_group_ingress(GroupId=sg, IpPermissions=[{'IpProtocol': 'tcp', 'FromPort': 22, 'ToPort': 22, 'IpRanges': [{'CidrIp': '0.0.0.0/0'}]}])
ec2.run_instances(ImageId='ami-12c6146b', MinCount=1, MaxCount=1, InstanceType='t2.micro', SubnetId=pub, SecurityGroupIds=[sg], TagSpecifications=[{'ResourceType': 'instance', 'Tags': [{'Key': 'Name', 'Value': 'web-1'}]}])
ec2.create_volume(AvailabilityZone='us-east-1a', Size=100, VolumeType='gp2')
ec2.allocate_address(Domain='vpc')
s3 = boto3.client('s3', **kw)
s3.create_bucket(Bucket='sahaba-e2e-logs')
iam = boto3.client('iam', **kw)
trust = {'Version': '2012-10-17', 'Statement': [{'Effect': 'Allow', 'Principal': {'AWS': 'arn:aws:iam::123456789012:root'}, 'Action': 'sts:AssumeRole'}]}
iam.create_role(RoleName='SahabaScanBroker', AssumeRolePolicyDocument=json.dumps(trust))
iam.create_role(RoleName='SahabaCloudIntelligenceReadOnly', AssumeRolePolicyDocument=json.dumps(trust))
iam.create_user(UserName='legacy-admin')
pol = iam.create_policy(PolicyName='full-admin', PolicyDocument=json.dumps({'Version': '2012-10-17', 'Statement': [{'Effect': 'Allow', 'Action': '*', 'Resource': '*'}]}))['Policy']['Arn']
iam.attach_user_policy(UserName='legacy-admin', PolicyArn=pol)
iam.create_access_key(UserName='legacy-admin')
sqs = boto3.client('sqs', **kw)
sqs.create_queue(QueueName='orders')
ddb = boto3.client('dynamodb', **kw)
ddb.create_table(TableName='orders', KeySchema=[{'AttributeName': 'pk', 'KeyType': 'HASH'}], AttributeDefinitions=[{'AttributeName': 'pk', 'AttributeType': 'S'}], BillingMode='PAY_PER_REQUEST')
lam_role = iam.create_role(RoleName='lambda-exec', AssumeRolePolicyDocument=json.dumps({'Version': '2012-10-17', 'Statement': [{'Effect': 'Allow', 'Principal': {'Service': 'lambda.amazonaws.com'}, 'Action': 'sts:AssumeRole'}]}))['Role']['Arn']
print('seeded', vpc, pub, priv, sg)
