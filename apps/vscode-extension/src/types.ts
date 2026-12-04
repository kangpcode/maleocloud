export interface AuthUser {
  id: string
  email: string
  name: string
  roles: string[]
  permissions: string[]
  internal: boolean
  organizationId: string | null
  organizationName: string | null
}

export interface Deployment {
  id: string
  project_id: string
  environment: 'production' | 'preview'
  status: 'queued' | 'building' | 'ready' | 'failed' | 'cancelled'
  framework: string
  commit_ref: string | null
  commit_message: string | null
  artifact_hash: string | null
  file_count: number
  size_bytes: number
  created_at: string
  finished_at: string | null
}

export interface Project {
  id: string
  name: string
  slug: string
  framework: string
  status: string
  repository: string | null
  primaryHostname: string | null
  latestDeployment: { id: string; status: string; created_at: string; environment: string } | null
  created_at: string
}

export interface DeploymentFile {
  path: string
  sha256: string
  content: string
}

export interface DeploymentResult {
  deployment: Deployment
  previewPath: string
}

export interface DeviceCode {
  deviceCode: string
  userCode: string
  verificationUri: string
  expiresIn: number
  interval: number
}
