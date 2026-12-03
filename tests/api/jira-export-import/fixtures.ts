// Export files written for these tests, in the three layouts the import
// reads. Nothing here comes from a real site.

/** Issues with a `fields` object and a `changelog`, under `issues`. */
export const API_JSON = {
  expand: "schema,names",
  startAt: 0,
  maxResults: 50,
  total: 3,
  issues: [
    {
      id: "10001",
      key: "OPS-1",
      fields: {
        summary: "Login page times out",
        description: "h2. Steps\n\nOpen the *login* page.",
        issuetype: { name: "Bug" },
        status: { name: "In Review", statusCategory: { name: "In Progress" } },
        priority: { name: "High" },
        assignee: {
          displayName: "Ada Lovelace",
          emailAddress: "ada@example.com",
        },
        reporter: {
          displayName: "Sam Outside",
          emailAddress: "sam@elsewhere.example",
        },
        labels: ["auth", "urgent"],
        components: [{ name: "Web" }],
        created: "2024-01-15T10:00:00.000+0000",
        updated: "2024-02-01T08:30:00.000+0100",
        duedate: "2024-03-01",
        resolutiondate: null,
        timeoriginalestimate: 7200,
        sprint: { name: "Sprint 4" },
        issuelinks: [
          { type: { name: "Blocks" }, outwardIssue: { key: "OPS-2" } },
          { type: { name: "Cloners" }, outwardIssue: { key: "OPS-3" } },
        ],
        comment: {
          comments: [
            {
              id: "501",
              author: { displayName: "Sam Outside" },
              body: "Seen on *staging* too.",
              created: "2024-01-16T09:00:00.000+0000",
            },
            {
              id: "502",
              author: { displayName: "Ada Lovelace" },
              body: "",
              created: "2024-01-17T09:00:00.000+0000",
            },
          ],
        },
        attachment: [
          {
            filename: "trace.log",
            content: "https://tracker.example/secure/attachment/1/trace.log",
          },
          { filename: "local.png", content: "file:///etc/passwd" },
        ],
      },
      changelog: {
        histories: [
          {
            author: { displayName: "Sam Outside" },
            created: "2024-01-15T11:00:00.000+0000",
            items: [
              { field: "status", fromString: "To Do", toString: "In Progress" },
              { field: "assignee", fromString: null, toString: "Ada Lovelace" },
            ],
          },
          {
            author: { displayName: "Ada Lovelace" },
            created: "2024-01-20T12:00:00.000+0000",
            items: [
              {
                field: "status",
                fromString: "In Progress",
                toString: "In Review",
              },
              { field: "Rank", fromString: "", toString: "" },
            ],
          },
        ],
      },
    },
    {
      id: "10002",
      key: "OPS-2",
      fields: {
        summary: "Rotate the signing key",
        description: {
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [{ type: "text", text: "First part." }],
            },
            {
              type: "paragraph",
              content: [{ type: "text", text: "Second part." }],
            },
          ],
        },
        issuetype: { name: "Sub-task" },
        status: { name: "Done", statusCategory: { name: "Done" } },
        priority: { name: "Low" },
        assignee: null,
        reporter: {
          displayName: "Ada Lovelace",
          emailAddress: "ada@example.com",
        },
        labels: [],
        created: "2024-01-10T10:00:00.000Z",
        updated: "2024-01-12T10:00:00.000Z",
        resolutiondate: "2024-01-12T10:00:00.000Z",
        parent: { key: "OPS-1" },
      },
      changelog: { histories: [] },
    },
    {
      id: "10003",
      key: "OPS-3",
      fields: {
        summary: "",
        status: { name: "To Do" },
        created: "not a date",
      },
    },
  ],
};

/** Flat issues with their own lists, under `projects`, with loose links. */
export const FLAT_JSON = {
  users: [
    { name: "ada", fullname: "Ada Lovelace", email: "ada@example.com" },
    { name: "sam", fullname: "Sam Outside" },
  ],
  links: [
    { name: "sub-task-link", sourceId: "2", destinationId: "1" },
    { name: "Duplicate", sourceId: "3", destinationId: "1" },
    { name: "Cloners", sourceId: "3", destinationId: "2" },
  ],
  projects: [
    {
      name: "Operations",
      key: "OPS",
      issues: [
        {
          externalId: "1",
          key: "OPS-11",
          summary: "Parent task",
          description: "Plain text.",
          issueType: "Task",
          status: "Open",
          priority: "Major",
          assignee: "ada",
          reporter: "sam",
          labels: ["ops"],
          created: "2023-05-01T09:00:00.000+0000",
          customFieldValues: [
            { fieldName: "Story Points", value: "5" },
            { fieldName: "Sprint", value: "Sprint 9" },
          ],
          comments: [
            {
              body: "From the flat file.",
              author: "sam",
              created: "2023-05-02T09:00:00.000+0000",
            },
          ],
          attachments: [
            {
              name: "plan.pdf",
              attacher: "sam",
              uri: "https://tracker.example/files/plan.pdf",
            },
          ],
          history: [
            {
              author: "ada",
              created: "2023-05-03T09:00:00.000+0000",
              items: [
                { field: "status", fromString: "Open", toString: "Closed" },
              ],
            },
          ],
        },
        {
          externalId: "2",
          key: "OPS-12",
          summary: "Child task",
          status: "Open",
          reporter: "ada",
        },
        {
          externalId: "3",
          key: "OPS-13",
          summary: "Same as the parent",
          status: "Closed",
        },
      ],
    },
  ],
};

/** The XML view of an issue list: one <item> per issue. */
export const LIST_XML = `<?xml version="1.0" encoding="UTF-8"?>
<!-- An issue list, written for the tests. -->
<rss version="0.92">
  <channel>
    <title>Issue list</title>
    <issue start="0" end="2" total="2"/>
    <item>
      <title>[OPS-21] Export fails &amp; hangs</title>
      <key id="20021">OPS-21</key>
      <summary>Export fails &amp; hangs</summary>
      <description>&lt;p&gt;Run the &lt;b&gt;export&lt;/b&gt; twice.&lt;/p&gt;&lt;ul&gt;&lt;li&gt;first&lt;/li&gt;&lt;li&gt;second&lt;/li&gt;&lt;/ul&gt;&lt;script&gt;alert(1)&lt;/script&gt;</description>
      <type id="1">Bug</type>
      <priority id="2">Critical</priority>
      <status id="3">In Progress</status>
      <statusCategory id="4" key="indeterminate" colorName="yellow"/>
      <assignee username="ada">Ada Lovelace</assignee>
      <reporter username="sam">Sam Outside</reporter>
      <labels><label>export</label><label>data</label></labels>
      <component>API</component>
      <created>Mon, 15 Jan 2024 10:00:00 +0000</created>
      <updated>Tue, 16 Jan 2024 11:30:00 +0100</updated>
      <due>Fri, 1 Mar 2024 00:00:00 +0000</due>
      <timeoriginalestimate seconds="3600">1 hour</timeoriginalestimate>
      <issuelinks>
        <issuelinktype id="1">
          <name>Relates</name>
          <outwardlinks description="relates to">
            <issuelink><issuekey id="20022">OPS-22</issuekey></issuelink>
          </outwardlinks>
        </issuelinktype>
      </issuelinks>
      <customfields>
        <customfield id="customfield_1" key="sprint">
          <customfieldname>Sprint</customfieldname>
          <customfieldvalues><customfieldvalue>Sprint 7</customfieldvalue></customfieldvalues>
        </customfield>
        <customfield id="customfield_2" key="points">
          <customfieldname>Story Points</customfieldname>
          <customfieldvalues><customfieldvalue>3.0</customfieldvalue></customfieldvalues>
        </customfield>
      </customfields>
      <comments>
        <comment id="900" author="Sam Outside" created="Mon, 15 Jan 2024 12:00:00 +0000">&lt;p&gt;Also on &lt;em&gt;staging&lt;/em&gt;.&lt;/p&gt;</comment>
        <comment id="901" author="Ada Lovelace" created="Mon, 15 Jan 2024 13:00:00 +0000"><![CDATA[<p>Fixed in <a href="https://example.com/c/1">this change</a>.</p>]]></comment>
      </comments>
      <attachments>
        <attachment id="77" name="dump.zip" size="1024" author="sam" created="Mon, 15 Jan 2024 12:30:00 +0000"/>
      </attachments>
    </item>
    <item>
      <title>[OPS-22] Second issue</title>
      <key id="20022">OPS-22</key>
      <summary>Second issue</summary>
      <description></description>
      <status id="1">Open</status>
      <statusCategory id="2" key="new" colorName="blue-gray"/>
      <assignee username="-1">Unassigned</assignee>
      <reporter username="ada">Ada Lovelace</reporter>
      <created>Tue, 16 Jan 2024 09:00:00 +0000</created>
      <parent id="20021">OPS-21</parent>
    </item>
  </channel>
</rss>
`;
