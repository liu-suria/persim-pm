import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewStatusMenuOpener } from '../src/review-site/status-menu-event';

test('status menu keeps pointer coordinates, ignores unauthorized input, and uses published defaults', () => {
  const events: string[] = [];
  const event = {clientX: 76, clientY: 43, preventDefault: () => events.push('prevent'), stopPropagation: () => events.push('stop')};
  const menus: Array<{kind:string; currentStatus:string; x:number; y:number; code?:string}> = [];
  const item = {id:'p', title:'首页', code:'P1'};
  reviewStatusMenuOpener(false, menu => menus.push(menu))(event, 'page', item);
  assert.deepEqual(events, []);
  assert.deepEqual(menus, []);
  const open = reviewStatusMenuOpener(true, menu => menus.push(menu));
  open(event, 'page', item);
  open(event, 'version', {...item,status:'planned'});
  open(event, 'requirement', {...item,status:'custom'});
  open(event, 'flow', {id:'f',title:'审核',projectFlowCode:'F1',reviewStatus:''});
  assert.deepEqual(menus.map(m=>[m.kind,m.currentStatus,m.code,m.x,m.y]),[
    ['page','ready','P1',76,43],['version','planned','P1',76,43],['requirement','custom','P1',76,43],['flow','ready','F1',76,43]
  ]);
  assert.deepEqual(events,Array.from({length:4},()=>['prevent','stop']).flat());
});
