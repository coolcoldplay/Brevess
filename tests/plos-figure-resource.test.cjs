const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {projectFile} = require('../scripts/project-paths.cjs');

const background = fs.readFileSync(projectFile('background.js'), 'utf8');
const fetchImage = background.slice(background.indexOf('async function fetchExportImageResourceUncached('),
    background.indexOf('async function fetchExportSnapshotResource('));
const owner = 'https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0017150';
const image = 'https://journals.plos.org/plosone/article/figure/image?size=large&id=10.1371/journal.pone.0017150.g001';
const cdn = 'https://corpus-prod.f505aadad1e46610c8f8563037eb3c4b.r2.cloudflarestorage.com';
const cdnImage = cdn + '/10.1371/journal.pone.0017150/1/pone.0017150.g001.PNG_L';
function harness(delivered) {
    const requests = [];
    const globals = {URL, resourceAuthority:(_,u)=>({sameOrigin:u.origin===new URL(owner).origin}),
        exportResourceDeadline:()=>({close(){},abort(){}}), bytesToBase64:()=> 'YQ==',
        SciLLM:{readBoundedBytes:async()=>new Uint8Array([97])},
        fetch:async(_,options)=>{
            requests.push(options);
            if (options.redirect === 'error') throw Error('redirect rejected');
            return {ok:true, status:200, url:delivered, headers:new Headers({'content-type':'image/png'}),
                body:{cancel:async()=>{}}};
        }};
    return {run:vm.runInNewContext(fetchImage+'\nfetchExportImageResourceUncached', globals),requests};
}
test('public PLOS artwork retains the publisher URL in exported resources', async()=>{
    const {run,requests} = harness(cdnImage+'?signature=test');
    const result=await run({url:image,resourceOwnerUrl:owner,documentUrl:owner});
    assert.equal(requests[0].credentials,'omit');
    assert.equal(result.sourceUrl,image);
    assert.equal(result.contentType,'image/png');
});
test('a different Figure, origin, or exact-source operation cannot use the PLOS redirect', async()=>{
    for (const delivered of [cdnImage.replace('.g001.', '.g002.'),cdnImage.replace(cdn,'https://example.org')]) {
        await assert.rejects(harness(delivered).run({url:image,resourceOwnerUrl:owner}),{code:'EXPORT_IMAGE_FETCH_FAILED'});
    }
    for (const message of [{url:image+'&next=elsewhere'}, {url:image.replace('.g001','.g002'),resourceOwnerUrl:owner+'0'},
        {url:image,requireExactSource:true}]) {
        const {run,requests}=harness(cdnImage);
        await assert.rejects(run({resourceOwnerUrl:owner,...message}),/redirect rejected/);
        assert.equal(requests[0].redirect,'error');
    }
});
