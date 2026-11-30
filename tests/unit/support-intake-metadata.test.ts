import {describe,expect,it} from 'vitest';
import {normalizeSupportIntakeMetadata} from '../../packages/domain/src/support-intake-metadata.js';
describe('reception metadata',()=>{
 it('normalizes only observed phone channel numbers; unknown number remains null',()=>{
  expect(normalizeSupportIntakeMetadata({channel:'PHONE',callerPhone:'+81 90 0000 0012',category:'PC'})).toEqual({channel:'PHONE',callerPhone:'09000000012',category:'PC'});
  expect(normalizeSupportIntakeMetadata({channel:'PHONE',callerPhone:null,category:null})).toEqual({channel:'PHONE',callerPhone:null,category:null});
  expect(normalizeSupportIntakeMetadata({channel:'WEB',callerPhone:null,category:null})).toEqual({channel:'WEB',callerPhone:null,category:null});
 });
 it('rejects controls, invalid number, and other channel number',()=>{
  for(const callerPhone of ['abc','090\n00000012','09000000012 ext 3',''])expect(normalizeSupportIntakeMetadata({channel:'PHONE',callerPhone,category:null})).toBeNull();
  expect(normalizeSupportIntakeMetadata({channel:'WEB',callerPhone:'09000000012',category:'PC'})).toBeNull();
 });
});
