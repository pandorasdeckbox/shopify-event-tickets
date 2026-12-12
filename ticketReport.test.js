import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildTicketReport, searchProducts } from './ticketReport.js';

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

test('limits catalog searches to non-archived event products', async t => {
  let variables;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    variables = JSON.parse(options.body).variables;
    return {
      ok: true,
      json: async () => ({ data: { products: { nodes: [] } } }),
    };
  });

  const products = await searchProducts(
    { shop: 'example.myshopify.com', accessToken: 'test-token' },
    'Chaos'
  );

  assert.deepEqual(products, []);
  assert.equal(variables.query, '(Chaos) AND product_type:EVENT AND -status:archived');
});

test('keeps the default catalog search scoped to non-archived event products', async t => {
  let variables;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    variables = JSON.parse(options.body).variables;
    return {
      ok: true,
      json: async () => ({ data: { products: { nodes: [] } } }),
    };
  });

  await searchProducts(
    { shop: 'example.myshopify.com', accessToken: 'test-token' }
  );

  assert.equal(variables.query, 'product_type:EVENT -status:archived');
});

test('returns catalog products newest-created first', async t => {
  let graphqlQuery;
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    graphqlQuery = JSON.parse(options.body).query;
    return {
      ok: true,
      json: async () => ({
        data: {
          products: {
            nodes: [
              {
                id: 'gid://shopify/Product/10',
                title: 'Older Event',
                createdAt: '2026-01-01T10:00:00Z',
                status: 'ACTIVE',
                variants: { nodes: [] },
              },
              {
                id: 'gid://shopify/Product/11',
                title: 'Newer Event',
                createdAt: '2026-02-01T10:00:00Z',
                status: 'ACTIVE',
                variants: { nodes: [] },
              },
            ],
          },
        },
      }),
    };
  });

  const products = await searchProducts(
    { shop: 'example.myshopify.com', accessToken: 'test-token' }
  );

  assert.deepEqual(
    products.map(product => product.title),
    ['Newer Event', 'Older Event']
  );
  assert.match(graphqlQuery, /createdAt/);
  assert.match(graphqlQuery, /sortKey: CREATED_AT, reverse: true/);
});
