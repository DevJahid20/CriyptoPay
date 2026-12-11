import { NextRequest } from 'next/server';
import {
  handleCreatePaymentSession,
  runWithGatewayAudit,
} from '@/lib/gatewayServer';

export async function POST(req: NextRequest) {
  return runWithGatewayAudit(req, '/api/v2/orders/create', (body, state) =>
    handleCreatePaymentSession(req, body, state)
  );
}
