import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../src/app.js';

test('a create receipt outlives restart and priority retirement, rejects changed intent, and stays within its project', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'order-receipt-'));
  const options = {dbPath: join(dir,'workbench.db'), requireAuth:false, seedDemo:false};
  let app = await createApp(options);
  t.after(async () => { await app.close(); rmSync(dir,{recursive:true,force:true}); });
  async function makeProject(slug: string) {
    const response = await app.inject({method:'POST',url:'/api/projects',payload:{slug,name:slug}});
    assert.equal(response.statusCode,201,response.body);
    return '/api/projects/'+response.json().id;
  }
  const first = await makeProject('receipt-a'), second = await makeProject('receipt-b');
  const requestId = '11111111111111111111111111111111';
  const input = {requestId, goal:'实际创建', priority:'p1'};
  const create = (base:string, payload:Record<string,unknown>) =>
    app.inject({method:'POST',url:base+'/work-orders',payload});
  const saved = await create(first,input);
  assert.equal(saved.statusCode,201,saved.body);
  const id = saved.json().workOrder.id;
  const dictionaries = (await app.inject({method:'GET',url:first+'/dictionaries'})).json().dictionaries;
  const changed = await app.inject({method:'PUT',url:first+'/dictionaries',payload:{
    priorities:dictionaries.priorities.filter((p:{key:string})=>p.key!=='p1')
  }});
  assert.equal(changed.statusCode,200,changed.body);
  await app.close();
  app = await createApp(options);
  const replay = await create(first,{priority:'p1',goal:input.goal,requestId});
  assert.equal(replay.statusCode,200,replay.body);
  assert.equal(replay.json().workOrder.id,id);
  const conflict = await create(first,{...input,goal:'另一个目标'});
  assert.equal(conflict.statusCode,409,conflict.body);
  assert.equal(conflict.json().createdOrderId,id);
  assert.equal((await create(first,{...input,requestId:'22222222222222222222222222222222'})).statusCode,400);
  const other = await create(second,input);
  assert.equal(other.statusCode,201,other.body);
  assert.notEqual(other.json().workOrder.id,id);
});
