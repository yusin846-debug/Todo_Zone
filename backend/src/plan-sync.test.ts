import { describe, expect, it } from 'vitest';
import { openDb } from './db/client.ts';
import { initializePlanSync, planSyncReady, readPlanOverrides, savePlanOverrides } from './services/plan-sync.ts';
describe('plan status sync',()=>{
  it('imports once, preserves remote changes, and ignores outdated slots',async()=>{
    const db=await openDb(':memory:');
    try {
      const plan={days:[['2026-12-02','test',[['12:00','A','가안']]]] as [string,string,[string,string,string][]][]};
      const id=(Math.imul(2166136261^65,16777619)>>>0).toString(16);
      expect(await planSyncReady(db)).toBe(false);
      await initializePlanSync(db);
      await savePlanOverrides(db,plan,{[id]:{base:'가안',status:'일정 협의 중'}},true);
      expect((await readPlanOverrides(db,plan))[id]?.status).toBe('일정 협의 중');
      await savePlanOverrides(db,plan,{[id]:{base:'가안',status:'완료'}},false);
      await savePlanOverrides(db,plan,{[id]:{base:'가안',status:'확정'}},true);
      expect((await readPlanOverrides(db,plan))[id]?.status).toBe('완료');
      await expect(savePlanOverrides(db,plan,{[id]:{base:'확정',status:'가안'}},false)).rejects.toThrow();
      await initializePlanSync(db);
      expect((await readPlanOverrides(db,plan))[id]?.status).toBe('완료');
    }finally{db.$client.close();}
  });
});
