import {expect,test} from '@playwright/test';

test('a failed business push can be tested without resending the original notification',async ({page}) => {
  const api = '**/api/notifications/push-channel';
  const attemptedAt = '2026-11-30T12:00:00.000Z';
  let probes = 0;
  await page.route(api,route => route.fulfill({json:{config:{
    enabled:true,channelType:'webhook',endpoint:'https://receiver.example.test/***',
    lastBusinessDelivery:{status:'failed',attemptedAt}
  }}}));
  await page.route(api + '/test',route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().postDataJSON()).toEqual({});
    probes++;
    return route.fulfill({json:{ok:true,status:204}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'站内通知',exact:true}).click();
  await page.getByRole('button',{name:'消息推送设置'}).click();
  const receipt = page.getByRole('region',{name:'最近业务投递'});
  await expect(receipt).toContainText('投递失败');
  await expect(receipt.locator('time')).toHaveAttribute('datetime',attemptedAt);
  await receipt.getByRole('button',{name:'复测已保存通道'}).click();
  await expect(page.getByText(/测试消息已发送/).first()).toBeVisible();
  await expect(receipt).toContainText('投递失败');
  expect(probes).toBe(1);
});

test('an open settings dialog follows a pending business receipt to its accepted result',async ({page}) => {
  let reads = 0;
  await page.route('**/api/notifications/push-channel',route => route.fulfill({json:{config:{
    enabled:true, channelType:'webhook',endpoint:'https://receiver.example.test/***',
    lastBusinessDelivery:{status:++reads === 1 ? 'pending' : 'accepted',attemptedAt:'2026-11-30T12:00:00.000Z'}
  }}}));
  await page.goto('/');
  await page.getByRole('button',{name:'站内通知',exact:true}).click();
  await page.getByRole('button',{name:'消息推送设置'}).click();
  const receipt = page.getByRole('region',{name:'最近业务投递'});
  await expect(receipt).toContainText('正在等待通道回执');
  await expect(receipt).toContainText('推送通道已接收');
});
