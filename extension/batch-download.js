'use strict';

chrome.runtime.onMessage.addListener((message,sender,reply) => {
  if (message?.kind!=='batch-download-file' || sender.id!==chrome.runtime.id || sender.tab ||
      !['questions.json','remaining-questions.json'].includes(message.filename) || typeof message.text!=='string') return;
  const url = URL.createObjectURL(new Blob([message.text],{type:'application/json;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = message.filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
  reply({started:true});
});
