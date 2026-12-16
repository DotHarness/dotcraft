import type { ForgeBranchPullResult, ForgeRefResult, ForgeRefTarget, ForgeRepo } from '../shared/forgeReferences'
import type { PullSnapshotResult } from './pullSnapshot'

export interface ForgeReader {
  readRef(target: ForgeRefTarget): Promise<ForgeRefResult>
  readBranchPull(repo: ForgeRepo, branch: string): Promise<ForgeBranchPullResult>
  readPullSnapshot(target: ForgeRefTarget): Promise<PullSnapshotResult>
}
