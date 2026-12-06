export type TicketDetails={guestCount?:number;note?:string};

export function ticketDetails(guests:string,text:string):TicketDetails|undefined{
  const count=guests.trim(),note=text.trim();
  const value=Number(count);
  if((count&&(!/^\d{1,3}$/.test(count)||value<1||value>999))||note.length>250)return undefined;
  return {...(count?{guestCount:value}:{}),...(note?{note}:{})};
}
