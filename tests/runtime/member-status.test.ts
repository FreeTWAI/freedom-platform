import {test} from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {Status} from '../../apps/portal-web/src/modules/MemberStatus.js';

test('generic member feedback preserves error and notice roles, text and styles independently',()=>{
 assert.equal(renderToStaticMarkup(React.createElement(Status,{})),'');
 assert.equal(renderToStaticMarkup(React.createElement(Status,{error:'錯誤',notice:'已完成'})),'<p role="alert" class="banner banner-error">錯誤</p><p role="status" class="banner status-note">已完成</p>');
 assert.equal(renderToStaticMarkup(React.createElement(Status,{error:null,notice:'已完成'})),'<p role="status" class="banner status-note">已完成</p>');
 assert.equal(renderToStaticMarkup(React.createElement(Status,{error:'錯誤',notice:null})),'<p role="alert" class="banner banner-error">錯誤</p>');
});
