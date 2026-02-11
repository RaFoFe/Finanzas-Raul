/* db.js - Persistencia en IndexedDB con fallback a localStorage */
(function(){
  const DB_NAME = "finanzas_raul";
  const STORE = "kv";
  const KEY = "appData";
  const LS_KEY = "finanzas_raul_appData";

  function hasIndexedDB(){
    return typeof indexedDB !== "undefined";
  }

  function openDB(){
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if(!db.objectStoreNames.contains(STORE)){
          db.createObjectStore(STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(){
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readonly");
      const store = tx.objectStore(STORE);
      const req = store.get(KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(value){
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      const store = tx.objectStore(STORE);
      const req = store.put(value, KEY);
      req.onsuccess = () => resolve(true);
      req.onerror = () => reject(req.error);
    });
  }

  function lsGet(){
    try{
      const raw = localStorage.getItem(LS_KEY);
      return raw ? JSON.parse(raw) : null;
    }catch(e){
      return null;
    }
  }

  function lsSet(value){
    try{
      localStorage.setItem(LS_KEY, JSON.stringify(value));
      return true;
    }catch(e){
      return false;
    }
  }

  window.DB = {
    async load(){
      if(hasIndexedDB()){
        try{
          const v = await idbGet();
          if(v) return v;
        }catch(e){}
      }
      return lsGet();
    },
    async save(data){
      if(hasIndexedDB()){
        try{
          await idbSet(data);
          return true;
        }catch(e){
          return lsSet(data);
        }
      }
      return lsSet(data);
    },
    async clear(){
      if(hasIndexedDB()){
        try{ await idbSet(null); }catch(e){}
      }
      try{ localStorage.removeItem(LS_KEY); }catch(e){}
    }
  };
})();
