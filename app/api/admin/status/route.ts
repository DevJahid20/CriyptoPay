import { NextRequest, NextResponse } from 'next/server';
import {
  ensureGatewayState,
  getClientIp,
  getFirestoreSyncStatus,
  withApiErrorGuard,
} from '@/lib/gatewayServer';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return withApiErrorGuard(async () => {
    const state = await ensureGatewayState({ force: true });
    const rate = state.readRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded.' }, { status: 429 });
    }
    const envSecret = Boolean(process.env.JAHID_X_ADMIN_SECRET?.trim());
    const fsStatus = getFirestoreSyncStatus();
    return NextResponse.json({
      setupRequired: !envSecret && !state.adminAuthRecord,
      envConfigured: envSecret,
      googleSignInEnabled: Boolean(state.firebaseProjectId),
      firestoreConnected: fsStatus.connected,
      firestorePermissionDenied: fsStatus.permissionDenied,
      firestoreError: fsStatus.lastError,
      firestoreProjectId: fsStatus.projectId,
      firestoreDatabaseId: fsStatus.databaseId,
    });
  });
}
