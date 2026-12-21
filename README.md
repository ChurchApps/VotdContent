# VotdContent
Verse of the Day Image Content

## Get Involved

### 🤝 Help Support Us

The only reason this program is free is because of the generous support from users. If you want to support us to keep this free, please head over to [ChurchApps](https://churchapps/partner) or [sponsor us on GitHub](https://github.com/sponsors/ChurchApps/). Thank you so much!

### 🏘️ Join the Community

We have a great community for end-users on [Facebook](https://www.facebook.com/churchapps.org). It's a good way to ask questions, get tips and follow new updates. Come join us!

### ⚠️ Report an Issue

If you discover an issue or have a feature request, simply submit it to our [issues log](https://github.com/ChurchApps/ChurchAppsSupport/issues). Don't be shy, that's how the program gets better.

### 💬 Join us on Slack

If you would like to contribute in any way, head over to our [Slack Channel](https://join.slack.com/t/livechurchsolutions/shared_invite/zt-i88etpo5-ZZhYsQwQLVclW12DKtVflg) and introduce yourself. We'd love to hear from you.

### 🏗️ Start Coding

## Image Creator Instructions
- Select a verse to create images for from the /v1/verses.json file.
- Create a new folder for the day in the file (Day 27 = /v1/27/).
- Create 3 variants of the same image 16:9 (3840x2160) , 9:16 (2160x3840) and 1:1 (2000x2000)
- Upload the files in the folder you created as 16x9.jpg, 9x16.jpg and 1x1.jpg
- Also upload the source file (.ai, .psd, etc) to a /source folder under the folder you created (/v1/27/source/day27.ai)

*If the verse selection in the json file is not a good choice, you may choose another.  Search the file to make sure it's not already in use and then update the reference field in verses.json to state the new verse.*

## Publish v2 to votd.org

In GitHub Actions, select **Deploy votd.org v2** and run it on **main**.
Leave the preview box checked for the first run. Review the S3 destination
and file list, then rerun from **Run workflow** with the box unchecked to publish.

The workflow reads the enabled CloudFront distribution for `votd.org` and
requires a single S3 origin at the bucket root with no additional cache
behaviors. It stops if the routing needs manual review. It syncs only `v2/`,
never deletes objects, invalidates `/v2/*`, and checks the public metadata,
a daily image and a Spanish verse file against the commit. GitHub Pages,
the homepage and v1 are independent of this workflow.

Provide the Actions secrets `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`
through the repository or organization. The deployment identity needs
`cloudfront:ListDistributions`, `s3:GetBucketLocation`, and `s3:ListBucket`
for the preview. Publishing also needs `s3:PutObject` under the bucket's
`v2/*` prefix and `cloudfront:CreateInvalidation` and
`cloudfront:GetInvalidation` on the votd.org distribution.
