export function isContractFolderUrl(raw:string):boolean {
 const url=raw.trim();
 if(url.length<1||url.length>2048||/[\p{Cc}\s\\]/u.test(url)||!url.startsWith('https://'))return false;
 try{
  const parsed=new URL(url);
  return parsed.protocol==='https:'&&!!parsed.hostname&&!parsed.username&&!parsed.password;
 }catch{return false;}
}
