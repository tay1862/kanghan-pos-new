import { expect,test } from 'bun:test';
import { ticketDetails } from './ticket-details';

test('ticket extras are optional and retain validated Lao notes as a scoped draft',()=>{
  expect(ticketDetails('',' ')).toEqual({});
  expect(ticketDetails(' 4 ',' ໃກ້ປ່ອງຢ້ຽມ  ')).toEqual({guestCount:4,note:'ໃກ້ປ່ອງຢ້ຽມ'});
  for(const bad of ['0','-1','1e1','1.5','1000'])expect(ticketDetails(bad,'')).toBeUndefined();
  expect(ticketDetails('2','ລ'.repeat(251))).toBeUndefined();
});
