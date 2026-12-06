let wishesState;
let selectedOwner = '';
let wishLoading = false;
function wishNotice(text) { $('wish-message').textContent=text; $('wish-message').hidden=!text; }
function saveParticipant(data) {
  joined={name:data.name,receipt:data.receipt};
  try {localStorage.setItem('santa-joined',JSON.stringify(joined));} catch {}
}
async function wishRequest(path,data={}) {return api(path,{...data,receipt:joined?.receipt || ''});}
async function wishAction(action) {
  if (wishLoading) return;
  wishLoading=true; $('wish-card').setAttribute('aria-busy','true');wishNotice('');
  const controls=[...$('wish-card').querySelectorAll('button,input,textarea,select')];
  controls.forEach(el=>{el.dataset.wasDisabled=String(el.disabled);el.disabled=true;});
  try {await action();}
  catch(error) {
    wishNotice(error.message || 'Could not reach the wish lists. Please try again.');
    if(error.status===401) {document.body.classList.remove('signed-in');$('wish-workspace').hidden=true;$('wish-access').hidden=false;}
    if(error.status===409) {try {renderWishes(await wishRequest('/wishes/list'));} catch {}}
  } finally {
    controls.forEach(el=>{el.disabled=el.dataset.wasDisabled==='true';});
    wishLoading=false;$('wish-card').removeAttribute('aria-busy');
  }
}
function renderWishes(data) {
  wishesState=data;$('wish-access').hidden=true;$('wish-workspace').hidden=false;
  document.body.classList.add('signed-in');
  $('wish-identity').textContent=`Signed in as ${data.name}`;
  if(!data.lists.some(list=>list.id===selectedOwner)) selectedOwner='';
  $('tree-presents').replaceChildren();
  // Presents never show claim counts, completion badges, or buyer identities.
  for(let i=0;i<6;i++) {
    const list=data.lists[i];
    const present=document.createElement('button');present.type='button';present.className='tree-present';
    const box=document.createElement('span');box.className='present-box';box.setAttribute('aria-hidden','true');
    const bow=document.createElement('i');bow.className='present-bow';box.append(bow);
    const tag=document.createElement('span');tag.className='present-tag';
    const name=document.createElement('span');name.className='present-name';name.textContent=list?list.name:'A Santa to come';
    const caption=document.createElement('small');caption.textContent=list?(list.own?'your wish list':'open wish list'):'waiting to join';
    tag.append(name,caption);present.append(box,tag);
    if(list) {
      present.dataset.owner=list.id;present.setAttribute('aria-label',`${list.name}’s wish list${list.own?' (your list)':''}`);
      present.addEventListener('click',()=>{
        selectedOwner=list.id;wishNotice('');renderSelectedList();$('list-title').focus();
        // Retrieve current claims when a present is opened, without blocking navigation.
        wishAction(async()=>renderWishes(await wishRequest('/wishes/list')));
      });
    } else {present.disabled=true;present.setAttribute('aria-label','Waiting for another participant');}
    $('tree-presents').append(present);
  }
  renderSelectedList();
}
function renderSelectedList() {
  const list=wishesState.lists.find(list=>list.id===selectedOwner);
  $('tree-home').hidden=Boolean(list);$('wish-list-panel').hidden=!list;
  if(!list)return;
  $('list-title').textContent=list.own?'Your wish list.':`${list.name}’s wish list.`;
  $('wish-form').hidden=!list.own;
  $('wish-guidance').textContent=list.own?'Add or remove your ideas here. Whether an item is claimed stays hidden from you.':'Check an item to claim it so other Santas know it’s covered. Only you can undo your own claims; the list’s owner cannot see them.';
  $('wish-items').replaceChildren();
  if(!list.items.length) {
    const empty=document.createElement('p');empty.className='wish-empty';empty.textContent=list.own?'Your wish list is waiting for its first little hint.':'No wishes yet. Check back for a few ideas.';$('wish-items').append(empty);
  }
  for(const item of list.items) {
    const card=document.createElement('article');card.className='wish-item';
    const title=document.createElement('h3');title.textContent=item.title;card.append(title);
    if(item.description){const description=document.createElement('p');description.className='wish-description';description.textContent=item.description;card.append(description);}
    if(item.link){try {const url=new URL(item.link);if(['http:','https:'].includes(url.protocol)){const link=document.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';link.className='wish-product-link';link.textContent='View item ↗';card.append(link);}}catch{}}
    if(list.own) {
      const remove=document.createElement('button');remove.type='button';remove.className='remove';remove.textContent='Remove item';remove.setAttribute('aria-label',`Remove ${item.title}`);
      remove.addEventListener('click',()=>{if(confirm(`Remove “${item.title}” from your wish list?`))wishAction(async()=>renderWishes(await wishRequest('/wishes/remove',{itemId:item.id})));});card.append(remove);
    } else {
      const label=document.createElement('label');label.className='wish-claim';
      const box=document.createElement('input');box.type='checkbox';box.checked=Boolean(item.claimed);box.disabled=Boolean(item.claimed&&!item.mine);
      const text=document.createElement('span');text.textContent=item.mine?'Claimed by you — uncheck to release':item.claimed?'Claimed by another Santa':'I’ll get this';
      box.addEventListener('change',()=>wishAction(async()=>{
        const intended=box.checked;box.checked=Boolean(item.claimed);
        renderWishes(await wishRequest('/wishes/claim',{ownerId:list.id,itemId:item.id,claimed:intended}));
      }));
      label.append(box,text);card.append(label);
    }
    $('wish-items').append(card);
  }
}
async function openWishes() {
  if(organizer)return;
  $('wish-card').hidden=false;
  if(!joined?.receipt){document.body.classList.remove('signed-in');selectedOwner='';$('wish-workspace').hidden=true;$('wish-access').hidden=false;return;}
  await wishAction(async()=>renderWishes(await wishRequest('/wishes/list')));
}
$('back-to-tree').addEventListener('click',()=>{
  const previousOwner=selectedOwner;selectedOwner='';wishNotice('');renderSelectedList();
  [...$('tree-presents').children].find(button=>button.dataset.owner===previousOwner)?.focus();
});
$('wish-form').addEventListener('submit',e=>{e.preventDefault();wishAction(async()=>{
  const data=await wishRequest('/wishes/add',{title:$('wish-item-title').value,description:$('wish-description').value,link:$('wish-link').value});
  $('wish-form').reset();renderWishes(data);wishNotice('Your wish was added.');
});});
$('access-form').addEventListener('submit',e=>{e.preventDefault();wishAction(async()=>{
  const result=await api('/access/request',{email:$('access-email').value});wishNotice(result.message);
});});
$('wish-refresh').addEventListener('click',()=>openWishes());
$('wish-signout').addEventListener('click',()=>{
  joined=null;wishesState=null;try{localStorage.removeItem('santa-joined');}catch{}
  $('wish-items').replaceChildren();$('tree-presents').replaceChildren();$('wish-form').reset();openWishes();refreshPublic();
});
let lastWishReceipt;
window.addEventListener('santa-identity',()=>{if(lastWishReceipt!==joined?.receipt){lastWishReceipt=joined?.receipt;openWishes();}});
(async()=>{
  if(organizer)return;
  const fragment=new URLSearchParams(location.hash.slice(1)),access=fragment.get('access');
  if(access){
    history.replaceState(null,'',location.pathname+location.search);$('wish-card').hidden=false;
    await wishAction(async()=>{saveParticipant(await api('/access/finish',{access}));renderWishes(await wishRequest('/wishes/list'));wishNotice('You’re signed in. Your sign-in link has been used.');});
    refreshPublic();
  } else await openWishes();
})();
