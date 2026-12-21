//! An independent caller that brings its own provider. It uses nib-model and nothing else.

use std::{
    future::Future,
    pin::pin,
    task::{Context, Poll, Waker},
};

use nib_model::{Destination, End, Event, EventStream, Provider, Request, Stop, collect, events};

struct Echo;

impl Provider for Echo {
    fn destination(&self) -> Destination {
        Destination { model: "echo".into(), host: "this process".into(), local: true }
    }
    fn stream(&self, request: Request) -> EventStream {
        let mut words: Vec<Event> = request.messages.last().map_or_else(Vec::new, |message| {
            message.text().split_inclusive(' ').map(|word| Event::Text(word.into())).collect()
        });
        words.push(Event::End(End::new(Stop::Finished)));
        events(words)
    }
}

#[test]
fn a_caller_needs_only_the_model_crate() {
    let mut seen = 0;
    let answer = pin!(collect(Echo.stream(Request::ask("no runtime needed")), |_| seen += 1));
    // Nothing here waits, so one poll finishes it, without an async runtime.
    let Poll::Ready(answer) = answer.poll(&mut Context::from_waker(Waker::noop())) else { panic!("not ready") };
    assert_eq!((answer.text.as_str(), answer.end.stop), ("no runtime needed", Stop::Finished));
    assert_eq!(seen, 4);
}
