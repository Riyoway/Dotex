import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { WorkDesk } from './WorkDesk'
import { RequestsProvider, RequestsPane, RequestComposer, ChatLinks, ChatHeading, ChatRefresh } from './RequestBox'
import './desk.css'
import './work-desk.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RequestsProvider>
      <WorkDesk requestAction={<ChatRefresh/>} chatHeading={<ChatHeading/>}
        chatLinks={<ChatLinks/>} requestsPane={<RequestsPane/>} composer={active => <RequestComposer active={active}/>}/>
    </RequestsProvider>
  </StrictMode>
)
