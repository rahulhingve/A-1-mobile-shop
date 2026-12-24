import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { AppEnv } from '../env.js';

export interface PrintQueueEvent {
  type: 'print_job.created' | 'print_job.printed';
  jobId: string;
  invoiceId: string;
  invoiceNo: string;
  customerName: string;
  grandTotalPaise: number;
  paperSize: string;
  requestedByName: string;
  createdAt: string;
}

export interface ScanRelayEvent {
  type: 'scan.imei';
  imeis: string[];
  serialNo: string | null;
  rawCode: string;
  target: 'INVENTORY' | 'BILLING';
  scannedByName: string;
  scannedAt: string;
}

export type ShopRealtimeEvent = PrintQueueEvent | ScanRelayEvent;

export interface IRealtimePublisher {
  publishPrintEvent(event: PrintQueueEvent): Promise<void>;
  publishScanEvent(event: ScanRelayEvent): Promise<void>;
  subscribe(listener: (event: ShopRealtimeEvent) => void): () => void;
}

export class HybridRealtimePublisher implements IRealtimePublisher {
  private readonly emitter = new EventEmitter();

  constructor(private readonly env: AppEnv) {
    this.emitter.setMaxListeners(100);
  }

  subscribe(listener: (event: ShopRealtimeEvent) => void): () => void {
    this.emitter.on('shop_event', listener);
    return () => {
      this.emitter.off('shop_event', listener);
    };
  }

  async publishPrintEvent(event: PrintQueueEvent): Promise<void> {
    await this.dispatch(event);
  }

  async publishScanEvent(event: ScanRelayEvent): Promise<void> {
    await this.dispatch(event);
  }

  private async dispatch(event: ShopRealtimeEvent): Promise<void> {
    // 1. Always emit locally for built-in SSE stream (dev / single-node)
    this.emitter.emit('shop_event', event);

    // 2. When Pusher Channels credentials are configured, trigger live cloud push
    if (!this.env.PUSHER_APP_ID || !this.env.PUSHER_KEY || !this.env.PUSHER_SECRET) {
      return;
    }

    const bodyStr = JSON.stringify({
      name: event.type,
      channels: ['shop-print-queue'],
      data: JSON.stringify(event),
    });

    const bodyMd5 = crypto.createHash('md5').update(bodyStr).digest('hex');
    const authTimestamp = Math.floor(Date.now() / 1000);
    const reqPath = `/apps/${this.env.PUSHER_APP_ID}/events`;
    const queryWithoutSig = `auth_key=${this.env.PUSHER_KEY}&auth_timestamp=${authTimestamp}&auth_version=1.0&body_md5=${bodyMd5}`;
    const stringToSign = `POST\n${reqPath}\n${queryWithoutSig}`;
    const authSignature = crypto.createHmac('sha256', this.env.PUSHER_SECRET).update(stringToSign).digest('hex');

    const url = `https://api-${this.env.PUSHER_CLUSTER}.pusher.com${reqPath}?${queryWithoutSig}&auth_signature=${authSignature}`;
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
      });
    } catch (err) {
      console.error('Pusher publish failed (local SSE still delivered):', err);
    }
  }
}
