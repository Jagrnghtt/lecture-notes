import test from "node:test";
import assert from "node:assert/strict";
import {registerHooks} from "node:module";

registerHooks({
  resolve(specifier,context,next){
    if(specifier==="./transcribe")return next("./transcribe.ts",context);
    return next(specifier,context);
  }
});
const {study,writeNotes}=await import("../src/lib/gemini/study.ts");
process.env.GEMINI_API_KEY="fixture";
const tables={
  lectures:{title:"Memory",courses:{glossary:["Rose"]}},
  templates:{instructions:"Write a quiz"},
  transcripts:[{segment_id:"b",text:"second"},{segment_id:"a",text:"first"}],
  segments:[{id:"a",segment_index:0},{id:"b",segment_index:1}],
  notes:[{content_md:"Prior notes"}],
};
const writes=[];
const db={from(table){
  return {
    select(){return this},eq(){return this},order(){return this},single(){return this},limit(){return this},
    then(resolve){resolve({data:tables[table]})},
    upsert(data){writes.push(data);return this},update(data){writes.push(data);return this},
  };
}};
function mockGemini(check){
  global.fetch=async(_,init)=>{
    const body=JSON.parse(init.body);
    check(body.systemInstruction.parts[0].text,JSON.parse(body.contents[0].parts[0].text));
    return Response.json({candidates:[{content:{parts:[{text:"## Example"}]},finishReason:"STOP"}]});
  };
}
test("ordered transcript, glossary, template and saved note",async()=>{
  mockGemini((prompt,context)=>{
    assert.match(prompt,/Write a quiz/);
    assert.deepEqual(context.lecture.courses.glossary,["Rose"]);
    assert.deepEqual(context.source.map(s=>s.text),["first","second"]);
  });
  await writeNotes(db,{payload:{templateId:"t"},lecture_id:"l",id:"job",attempts:0,user_id:"u"});
  assert.equal(writes[0].content_md,"## Example");
  assert.equal(writes[0].id,"job");
  assert.equal(writes[1].status,"done");
});
test("chat includes notes and question",async()=>{
  mockGemini((prompt,context)=>{
    assert.equal(context.notes[0].content_md,"Prior notes");
    assert.equal(context.question,"What is retrieval?");
  });
  await study(db,"l",null,"What is retrieval?");
});
test("incomplete lecture never sent",async()=>{
  tables.segments.push({id:"c",segment_index:2});
  await assert.rejects(study(db,"l",null),/Finish transcribing/);
  tables.segments.pop();
});
test("rate limits preserve the requested delay",async()=>{
  global.fetch=async()=>Response.json({}, {status:429,headers:{"Retry-After":"18"}});
  await assert.rejects(study(db,"l",null),e=>e.isRateLimit && e.retryAfterSeconds>=18);
});
