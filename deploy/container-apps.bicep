param location string = resourceGroup().location
param suffix string = uniqueString(resourceGroup().id)
param createJob bool = false
@description('Create the managed environment and its storage mount. Jobs are created only when this is also true.')
param createEnvironment bool = true
param imageTag string = 'latest'
param cronExpression string = '0 23 * * *'
@allowed(['Manual', 'Schedule'])
param triggerType string = 'Manual'
@secure()
param geminiApiKey string = ''
param geminiStore string = ''
@description('Reuse the current job secret when redeploying without supplying a new key. Requires an existing job.')
param reuseExistingKey bool = false

// Resolve the current key inside ARM; never return secret values in outputs.
resource existingJob 'Microsoft.App/jobs@2025-01-01' existing = {
  name: 'optibot-ingestion'
}

resource registry 'Microsoft.ContainerRegistry/registries@2023-07-01' = {
  name: 'optibot${suffix}'
  location: location
  sku: { name: 'Basic' }
  properties: { adminUserEnabled: false }
}
resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'optibot${suffix}'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: true
  }
}
resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    // Anonymous browser requests need a version that supports diagnostic append blobs.
    defaultServiceVersion: '2023-11-03'
  }
}
resource consoleLogs 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: 'insights-logs-containerappconsolelogs'
  properties: {
    publicAccess: 'Container'
  }
}
resource files 'Microsoft.Storage/storageAccounts/fileServices@2023-05-01' = {
  parent: storage
  name: 'default'
}
resource share 'Microsoft.Storage/storageAccounts/fileServices/shares@2023-05-01' = {
  parent: files
  name: 'optibot-data'
  properties: {
    shareQuota: 5
    enabledProtocols: 'SMB'
  }
}
resource workspace 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'optibot-logs'
  location: location
  properties: {
    retentionInDays: 30
    sku: { name: 'PerGB2018' }
  }
}
resource environment 'Microsoft.App/managedEnvironments@2026-07-01' = if (createEnvironment) {
  name: 'optibot-env'
  location: location
  properties: {
    environmentMode: 'WorkloadProfiles'
    workloadProfiles: [{ name: 'Consumption', workloadProfileType: 'Consumption' }]
    appLogsConfiguration: {
      destination: 'azure-monitor'
    }
  }
}
// Environment scope includes console and platform logs for every job execution.
resource logExport 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = if (createEnvironment) {
  name: 'optibot-logs'
  scope: environment
  properties: {
    storageAccountId: storage.id
    workspaceId: workspace.id
    logAnalyticsDestinationType: 'Dedicated'
    logs: [
      { category: 'ContainerAppConsoleLogs', enabled: true }
      { category: 'ContainerAppSystemLogs', enabled: true }
    ]
  }
}
resource mount 'Microsoft.App/managedEnvironments/storages@2025-01-01' = if (createEnvironment) {
  parent: environment
  name: 'optibot-data'
  properties: {
    azureFile: {
      accountName: storage.name
      accountKey: storage.listKeys().keys[0].value
      shareName: share.name
      accessMode: 'ReadWrite'
    }
  }
}
resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'optibot-job'
  location: location
}
var acrPullRole = subscriptionResourceId('Microsoft.Authorization/roleDefinitions', '7f951dda-4ed3-4680-a7ca-43fe172d538d')
resource pullAccess 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(registry.id, identity.id, acrPullRole)
  scope: registry
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: acrPullRole
  }
}
resource job 'Microsoft.App/jobs@2025-01-01' = if (createJob && createEnvironment) {
  name: 'optibot-ingestion'
  location: location
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    environmentId: environment!.id
    workloadProfileName: 'Consumption'
    configuration: {
      triggerType: triggerType
      replicaTimeout: 3600
      replicaRetryLimit: 0
      scheduleTriggerConfig: triggerType == 'Schedule' ? {
        cronExpression: cronExpression
        parallelism: 1
        replicaCompletionCount: 1
      } : null
      manualTriggerConfig: triggerType == 'Manual' ? {
        parallelism: 1
        replicaCompletionCount: 1
      } : null
      registries: [{ server: registry.properties.loginServer, identity: identity.id }]
      secrets: [{
        name: 'gemini-api-key'
        value: reuseExistingKey
          ? first(filter(any(existingJob.listSecrets()).value, secret => secret.name == 'gemini-api-key')).value
          : geminiApiKey
      }]
    }
    template: {
      containers: [{
        name: 'optibot'
        image: '${registry.properties.loginServer}/optibot:${imageTag}'
        command: ['python', 'main.py']
        args: []
        env: [
          { name: 'GEMINI_API_KEY', secretRef: 'gemini-api-key' }
          { name: 'GEMINI_FILE_SEARCH_STORE', value: geminiStore }
        ]
        resources: { cpu: 1, memory: '2Gi' }
        volumeMounts: [{ volumeName: 'data', mountPath: '/app/data' }]
      }]
      volumes: [{
        name: 'data'
        storageType: 'AzureFile'
        storageName: mount!.name
        mountOptions: 'uid=10001,gid=10001,dir_mode=0700,file_mode=0600'
      }]
    }
  }
  dependsOn: [pullAccess, logExport]
}
output registryName string = registry.name
output storageAccountName string = storage.name
output jobName string = 'optibot-ingestion'
