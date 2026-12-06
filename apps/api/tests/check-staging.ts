import { verifyStaging } from '../src/staging-preflight';

const file=process.argv[2];
if(!file||!file.endsWith('.local.json')){
  console.error('Pass a private, git-ignored JSON staging config ending in .local.json.');
  process.exit(1);
}
try{
  const config:unknown=await Bun.file(file).json();
  const findings=verifyStaging(config,{
    origin:process.env.KANGHAN_PILOT_APPROVED_ORIGIN,
    databaseId:process.env.KANGHAN_STAGING_DATABASE_ID,
    excludedIds:process.env.KANGHAN_STAGING_EXCLUDED_DATABASE_IDS?.split(',').filter(Boolean),
  });
  if(findings.length){
    for(const finding of findings)console.error(finding);
    process.exitCode=1;
  }else console.log('Offline staging checks passed only. Verify account, database and secrets separately after approval. Nothing deployed.');
}catch{
  console.error('Could not read the private staging JSON config.');
  process.exitCode=1;
}
