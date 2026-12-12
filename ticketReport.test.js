import assert from 'node:assert/strict';
import { test } from 'node:test';
import { archiveEventProduct, buildTicketReport, searchProducts } from './ticketReport.js';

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
  assert.equal(variables.query, '(Chaos) AND EVENT AND -status:archived');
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

  assert.equal(variables.query, 'EVENT AND -status:archived');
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
                productType: 'MTG - EVENT - Magic',
                status: 'ACTIVE',
                variants: { nodes: [] },
              },
              {
                id: 'gid://shopify/Product/11',
                title: 'Newer Event',
                createdAt: '2026-02-01T10:00:00Z',
                productType: 'MTG - EVENT - Magic',
                status: 'ACTIVE',
                variants: { nodes: [] },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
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

test('filters by EVENT in product type and continues through product pages', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const variables = JSON.parse(options.body).variables;
    requests.push(variables);
    const firstPage = requests.length === 1;
    const nodes = firstPage
      ? Array.from({ length: 25 }, (_, index) => ({
          id: `gid://shopify/Product/${index + 1}`,
          title: `EVENT - Non-event listing ${index + 1}`,
          createdAt: `2026-03-${String(25 - index).padStart(2, '0')}T10:00:00Z`,
          productType: 'Trading Cards',
          status: 'ACTIVE',
          variants: { nodes: [] },
        }))
      : [
          {
            id: 'gid://shopify/Product/100',
            title: 'MTG Sealed Chaos Prerelease',
            createdAt: '2026-12-12T10:00:00Z',
            productType: 'MTG - EVENT - Magic',
            status: 'ACTIVE',
            variants: { nodes: [] },
          },
          {
            id: 'gid://shopify/Product/101',
            title: 'Event supplies',
            createdAt: '2026-12-11T10:00:00Z',
            productType: 'Event Tickets',
            status: 'ACTIVE',
            variants: { nodes: [] },
          },
        ];

    return {
      ok: true,
      json: async () => ({
        data: {
          products: {
            nodes,
            pageInfo: firstPage
              ? { hasNextPage: true, endCursor: 'page-2' }
              : { hasNextPage: false, endCursor: null },
          },
        },
      }),
    };
  });

  const products = await searchProducts(
    { shop: 'example.myshopify.com', accessToken: 'test-token' }
  );

  assert.deepEqual(
    products.map(product => product.legacyResourceId),
    ['100', '101']
  );
  assert.deepEqual(requests.map(request => request.cursor), [null, 'page-2']);
});

test('archives an event product and verifies Shopify changed its status', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    const request = JSON.parse(options.body);
    requests.push(request);
    if (request.query.includes('ArchiveEventPreflight')) {
      return {
        ok: true,
        json: async () => ({
          data: {
            product: {
              id: 'gid://shopify/Product/123',
              productType: 'MTG - EVENT - Magic',
              status: 'ACTIVE',
            },
          },
        }),
      };
    }

    return {
      ok: true,
      json: async () => ({
        data: {
          productUpdate: {
            product: { id: 'gid://shopify/Product/123', status: 'ARCHIVED' },
            userErrors: [],
          },
        },
      }),
    };
  });

  const product = await archiveEventProduct(
    { shop: 'example.myshopify.com', accessToken: 'test-token' },
    '123'
  );

  assert.deepEqual(product, { id: 'gid://shopify/Product/123', status: 'ARCHIVED' });
  assert.deepEqual(requests[1].variables.input, {
    id: 'gid://shopify/Product/123',
    status: 'ARCHIVED',
  });
  assert.match(requests[1].query, /productUpdate\(input: \$input\)/);
});

test('does not archive products whose type does not contain EVENT', async t => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1;
    return {
      ok: true,
      json: async () => ({
        data: {
          product: {
            id: 'gid://shopify/Product/123',
            productType: 'Trading Cards',
            status: 'ACTIVE',
          },
        },
      }),
    };
  });

  await assert.rejects(
    archiveEventProduct(
      { shop: 'example.myshopify.com', accessToken: 'test-token' },
      '123'
    ),
    /Only products with EVENT in their product type/
  );
  assert.equal(requests, 1);
});

test('surfaces Shopify product update user errors', async t => {
  let requestCount = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requestCount += 1;
    return {
      ok: true,
      json: async () => ({
        data: requestCount === 1
          ? {
              product: {
                id: 'gid://shopify/Product/123',
                productType: 'MTG - EVENT - Magic',
                status: 'ACTIVE',
              },
            }
          : {
              productUpdate: {
                product: null,
                userErrors: [{ field: ['status'], message: 'Not authorized' }],
              },
            },
      }),
    };
  });

  await assert.rejects(
    archiveEventProduct(
      { shop: 'example.myshopify.com', accessToken: 'test-token' },
      '123'
    ),
    /Not authorized/
  );
});
