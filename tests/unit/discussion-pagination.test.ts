import {describe,it,expect} from 'vitest';
import {discussionPage} from '../../packages/shared/src/contracts/discussion-pagination.js';
describe('archive discussion pages',()=>{
 const ids=Array.from({length:47},(_,i)=>`discussion-${i+1}`);
 it('keeps stable groups over three pages without splitting or duplication',()=>{
  const pages=[1,2,3].map(p=>discussionPage(ids,p));expect(pages.map(p=>p.ids.length)).toEqual([20,20,7]);expect(pages.flatMap(p=>p.ids)).toEqual(ids);
 });
 it('follows explicit selection across pages without changing ordering',()=>{expect(discussionPage(ids,1,'discussion-47',true).page).toBe(3);expect(discussionPage(ids,2,'discussion-1',false).page).toBe(2)});
 it('clamps after results shrink and handles empty archives',()=>{expect(discussionPage(ids.slice(0,5),3).page).toBe(1);expect(discussionPage([],9)).toEqual({page:1,pages:1,start:0,ids:[]});expect(discussionPage(ids,NaN).page).toBe(1)});
});
