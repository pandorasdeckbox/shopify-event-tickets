import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTicketReport } from './ticketReport.js';

function makeOrder(name, id, firstName) {
  return {
    node: {
      legacyResourceId: id,
      name,
      createdAt: '2026-12-11T12:00:00Z',
      cancelledAt: null,
      displayFinancialStatus: 'PAID',
      email: `${firstName.toLowerCase()}@example.com`,
      customer: {
        firstName,
        lastName: 'Buyer',
        email: `${firstName.toLowerCase()}@example.com`,
      },
      lineItems: {
        edges: [{
          node: {
            quantity: 1,
            title: 'Event ticket',
            variantTitle: 'General admission',
            variant: {
              legacyResourceId: '42',
              product: {
                legacyResourceId: '10',
                title: 'Test Event',
              },
            },
          },
        }],
      },
    },
  };
}

test('sorts ticket buyers by ascending numeric order number', async t => {
  const orders = [
    makeOrder('#PDB1000', '1000', 'Alice'),
    makeOrder('#PDB20008', '20008', 'Bob'),
    makeOrder('#PDB999', '999', 'Cara'),
  ];

  t.mock.method(globalThis, 'fetch', async () => ({
    ok: true,
    json: async () => ({
      data: {
        orders: {
          edges: orders,
          pageInfo: {
            hasNextPage: false,
            endCursor: null,
          },
        },
      },
    }),
  }));

  const report = await buildTicketReport(
    { shop: 'example.myshopify.com', accessToken: 'test-token' },
    { productId: '10', variantId: '42' }
  );

  assert.deepEqual(
    report.rows.map(row => row.order),
    ['#PDB999', '#PDB1000', '#PDB20008']
  );
});
