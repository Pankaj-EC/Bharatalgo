import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveNseIndexOptionExpiry } from './historicalIndexExpiryCalendar';

test('NIFTY rolling weekly and monthly expiry resolve to the holiday-adjusted concrete contract',()=>{
  assert.equal(resolveNseIndexOptionExpiry('2026-11-02','NIFTY','WEEKLY',0)?.expiryDate,'2026-11-03');
  assert.deepEqual(resolveNseIndexOptionExpiry('2026-11-05','NIFTY','WEEKLY',0),
    {expiryDate:'2026-11-09',source:'NSE_CALENDAR_INFERENCE_V1:NIFTY:WEEKLY:0:2026-11-09',evidenceLevel:'exchange-calendar-inference'});
  assert.equal(resolveNseIndexOptionExpiry('2026-11-05','NIFTY','WEEKLY',1)?.expiryDate,'2026-11-17');
  assert.equal(resolveNseIndexOptionExpiry('2026-11-05','NIFTY','MONTHLY',0)?.expiryDate,'2026-11-23');
  assert.equal(resolveNseIndexOptionExpiry('2026-11-05','NIFTY','MONTHLY',1)?.expiryDate,'2026-12-29');
  assert.equal(resolveNseIndexOptionExpiry('2026-11-23','NIFTY','WEEKLY',0)?.expiryDate,'2026-12-01',
    'the monthly expiry week is excluded from the separate weekly listing');
});

test('NIFTY keeps Thursday expiries through August 2025 and changes to Tuesday from September',()=>{
  assert.equal(resolveNseIndexOptionExpiry('2025-01-02','NIFTY','WEEKLY')?.expiryDate,'2025-01-02');
  assert.equal(resolveNseIndexOptionExpiry('2025-04-03','NIFTY','WEEKLY')?.expiryDate,'2025-04-03',
    'the proposed Monday revision was deferred and did not take effect');
  assert.equal(resolveNseIndexOptionExpiry('2025-04-10','NIFTY','WEEKLY')?.expiryDate,'2025-04-10');
  assert.equal(resolveNseIndexOptionExpiry('2025-08-28','NIFTY','WEEKLY')?.expiryDate,'2025-08-28');
  assert.equal(resolveNseIndexOptionExpiry('2025-09-02','NIFTY','WEEKLY')?.expiryDate,'2025-09-02');
  assert.equal(resolveNseIndexOptionExpiry('2025-09-02','NIFTY','MONTHLY')?.expiryDate,'2025-09-30');
});

test('NSE product expiry changes are applied by effective date',()=>{
  assert.equal(resolveNseIndexOptionExpiry('2024-02-02','BANKNIFTY','MONTHLY')?.expiryDate,'2024-02-29');
  assert.equal(resolveNseIndexOptionExpiry('2024-03-01','BANKNIFTY','MONTHLY')?.expiryDate,'2024-03-27');
  assert.equal(resolveNseIndexOptionExpiry('2025-01-02','BANKNIFTY','MONTHLY')?.expiryDate,'2025-01-30');
  assert.equal(resolveNseIndexOptionExpiry('2025-09-01','BANKNIFTY','MONTHLY')?.expiryDate,'2025-09-30');
  assert.equal(resolveNseIndexOptionExpiry('2024-12-02','FINNIFTY','MONTHLY')?.expiryDate,'2024-12-31');
  assert.equal(resolveNseIndexOptionExpiry('2025-01-02','FINNIFTY','MONTHLY')?.expiryDate,'2025-01-30');
  assert.equal(resolveNseIndexOptionExpiry('2023-04-24','MIDCPNIFTY','MONTHLY')?.expiryDate,'2023-04-25');
  assert.equal(resolveNseIndexOptionExpiry('2023-04-26','MIDCPNIFTY','MONTHLY')?.expiryDate,'2023-05-31');
  assert.equal(resolveNseIndexOptionExpiry('2023-04-24','MIDCPNIFTY','WEEKLY')?.expiryDate,'2023-04-26');
  assert.equal(resolveNseIndexOptionExpiry('2023-08-01','MIDCPNIFTY','MONTHLY')?.expiryDate,'2023-08-28');
  assert.equal(resolveNseIndexOptionExpiry('2023-08-16','MIDCPNIFTY','WEEKLY')?.expiryDate,'2023-08-16');
  assert.equal(resolveNseIndexOptionExpiry('2023-08-17','MIDCPNIFTY','WEEKLY')?.expiryDate,'2023-08-21');
});

test('NIFTY and BANKNIFTY long-dated expiry families use their own schedules',()=>{
  assert.equal(resolveNseIndexOptionExpiry('2024-09-02','NIFTY','QUARTERLY')?.expiryDate,'2024-09-26');
  assert.equal(resolveNseIndexOptionExpiry('2024-09-02','NIFTY','HALF_YEARLY')?.expiryDate,'2024-12-26');
  assert.equal(resolveNseIndexOptionExpiry('2025-09-02','NIFTY','QUARTERLY')?.expiryDate,'2025-09-30');
  assert.equal(resolveNseIndexOptionExpiry('2025-09-02','NIFTY','HALF_YEARLY')?.expiryDate,'2025-12-30');
  assert.equal(resolveNseIndexOptionExpiry('2025-06-02','BANKNIFTY','QUARTERLY')?.expiryDate,'2025-06-26');
  assert.equal(resolveNseIndexOptionExpiry('2025-09-02','BANKNIFTY','QUARTERLY')?.expiryDate,'2025-09-30');
  assert.equal(resolveNseIndexOptionExpiry('2026-11-05','BANKNIFTY','HALF_YEARLY'),null);
});

test('resolver stays silent outside verified product/exchange scope and after weekly discontinuation',()=>{
  assert.equal(resolveNseIndexOptionExpiry('2026-11-05','SENSEX','WEEKLY'),null);
  assert.equal(resolveNseIndexOptionExpiry('2017-04-03','NIFTY','MONTHLY'),null);
  assert.equal(resolveNseIndexOptionExpiry('2024-11-20','FINNIFTY','WEEKLY'),null);
  assert.equal(resolveNseIndexOptionExpiry('2024-11-19','FINNIFTY','WEEKLY',1),null);
  assert.equal(resolveNseIndexOptionExpiry('2027-01-05','NIFTY','WEEKLY'),null);
});
